package com.finance.finance.modules.group.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.common.enums.MessageType;
import com.finance.finance.common.pagination.HistoryCursor;
import com.finance.finance.modules.user.entity.User;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import java.util.Map;
import java.util.HashSet;
import com.finance.finance.common.enums.GroupStatus;
import com.finance.finance.common.exception.BusinessException;
import org.springframework.http.HttpStatus;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import com.finance.finance.modules.group.exception.ResourceNotFoundException;
import com.finance.finance.modules.group.dto.request.MarkMessagesReadRequest;
import com.finance.finance.modules.group.dto.request.SendMessageRequest;
import com.finance.finance.modules.group.dto.request.UpdateMessageRequest;
import com.finance.finance.modules.group.dto.response.MessageResponse;
import com.finance.finance.modules.group.entity.*;
import com.finance.finance.modules.group.repository.*;
import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.common.upload.FileUploadValidator;
import com.finance.finance.common.upload.ImageCompressionHelper;
import com.finance.finance.common.upload.ImageUploadMetadata;
import com.finance.finance.common.upload.MediaThumbnails;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class GroupMessageService {

    private static final String ATTACHMENT_UPLOAD_DIR = "uploads/group-messages";

    private static final long TYPING_TTL_MILLIS = 5_000;
    private final ConcurrentHashMap<UUID, ConcurrentHashMap<UUID, Long>> typingStatus = new ConcurrentHashMap<>();

    public void setTyping(UUID groupId, UUID userId, boolean typing) {
        requireMember(groupId, userId);
        requireActiveGroup(groupRepository.findByIdAndNotDeleted(groupId).orElseThrow(this::groupNotFound));
        if (typing) {
            typingStatus.compute(groupId, (group, users) -> {
                var active = users == null ? new ConcurrentHashMap<UUID, Long>() : users;
                active.put(userId, System.currentTimeMillis());
                return active;
            });
        } else {
            typingStatus.computeIfPresent(groupId, (group, users) -> {
                users.remove(userId);
                return users.isEmpty() ? null : users;
            });
        }
    }

    public List<UUID> getTypingUsers(UUID groupId, UUID excludeUserId) {
        requireReadableGroup(groupId, excludeUserId);
        var users = typingStatus.get(groupId);
        if (users == null) return List.of();
        long cutoff = System.currentTimeMillis() - TYPING_TTL_MILLIS;
        return users.entrySet().stream()
                .filter(entry -> !entry.getKey().equals(excludeUserId) && entry.getValue() > cutoff)
                .map(java.util.Map.Entry::getKey)
                .toList();
    }

    @Scheduled(fixedDelay = TYPING_TTL_MILLIS)
    void expireTyping() {
        long cutoff = System.currentTimeMillis() - TYPING_TTL_MILLIS;
        typingStatus.forEach((groupId, ignored) -> typingStatus.computeIfPresent(groupId, (group, users) -> {
            users.values().removeIf(timestamp -> timestamp <= cutoff);
            return users.isEmpty() ? null : users;
        }));
    }

    private final GroupMessageRepository messageRepository;
    private final GroupMessageAttachmentRepository attachmentRepository;
    private final GroupMessageReadRepository readRepository;
    private final com.finance.finance.modules.group.repository.GroupMessageReactionRepository reactionRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupExpenseRepository expenseRepository;
    private final com.finance.finance.modules.user.repository.UserRepository userRepository;
    private final com.finance.finance.modules.group.repository.GroupRepository groupRepository;
    private final com.finance.finance.modules.notification.service.NotificationService notificationService;
    private final com.fasterxml.jackson.databind.ObjectMapper objectMapper;
    private final FileUploadValidator fileUploadValidator;
    private final AttachmentUrlSigner attachmentUrlSigner;
    private final ImageCompressionHelper imageCompressionHelper;
    private final MediaThumbnails mediaThumbnails;

    @Transactional
    public MessageResponse.AttachmentSummary uploadAttachment(UUID groupId, MultipartFile file, UUID currentUserId) throws IOException {
        requireMember(groupId, currentUserId);
        requireActiveGroup(groupRepository.findByIdAndNotDeleted(groupId).orElseThrow(this::groupNotFound));

        FileUploadValidator.ValidatedUpload validated =
                fileUploadValidator.validate(file, FileUploadValidator.Policy.GROUP_IMAGE);

        Path uploadPath = Paths.get(ATTACHMENT_UPLOAD_DIR);
        String originalFilename = sanitizeDisplayName(file.getOriginalFilename());

        ImageCompressionHelper.SavedImage savedImage = imageCompressionHelper.saveCompressed(
                file, uploadPath, groupId + "_" + currentUserId + "_" + UUID.randomUUID(), validated, 1600, 0.82f);

        String fileKey = "/" + ATTACHMENT_UPLOAD_DIR + "/" + savedImage.filename();
        String mimeType = savedImage.contentType();
        long fileSize = savedImage.sizeBytes();
        Integer width = savedImage.width();
        Integer height = savedImage.height();

        return MessageResponse.AttachmentSummary.builder()
                .fileKey(fileKey)
                .fileName(originalFilename)
                .mimeType(mimeType)
                .fileSize(fileSize)
                .width(width)
                .height(height)
                .build();
    }

    @Transactional
    public MessageResponse sendMessage(UUID groupId, SendMessageRequest request, UUID currentUserId, String key) {
        Group group = lockGroupForWrite(groupId, currentUserId);
        if (key != null && !key.matches("[A-Za-z0-9._:-]{1,128}")) {
            throw new IllegalArgumentException("Invalid message idempotency key");
        }
        String payloadHash = key == null ? null : hashPayload(request);
        if (key != null) {
            var existing = messageRepository.findByGroupIdAndSenderIdAndClientMessageKey(groupId, currentUserId, key);
            if (existing.isPresent()) {
                GroupMessage prior = existing.get();
                if (!payloadHash.equals(prior.getClientPayloadHash())) {
                    throw new BusinessException("Idempotency key was already used for a different message",
                            "MESSAGE_IDEMPOTENCY_MISMATCH", HttpStatus.CONFLICT);
                }
                if (prior.getDeletedAt() != null) throw new ResourceNotFoundException("Message has been deleted");
                return buildMessageResponse(prior, currentUserId);
            }
        }

        requireActiveGroup(group);
        validateMessage(groupId, request);

        GroupMessage message = GroupMessage.builder()
                .groupId(groupId)
                .senderId(currentUserId)
                .clientMessageKey(key)
                .clientPayloadHash(payloadHash)
                .messageType(request.getMessageType())
                .content(request.getContent())
                .replyToMessageId(request.getReplyToMessageId())
                .expenseId(request.getExpenseId())
                .mentionedUserIds(serializeMentions(request.getMentionedUserIds()))
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();

        message = messageRepository.save(message);

        // Create attachments if provided
        if (request.getAttachments() != null && !request.getAttachments().isEmpty()) {
            final UUID messageId = message.getId();
            var usedKeys = new java.util.HashSet<String>();
            List<GroupMessageAttachment> attachments = request.getAttachments().stream()
                    .map(dto -> {
                        Path storedFile = resolvePendingAttachment(groupId, currentUserId, dto.getFileKey());
                        String storedKey = "/" + storedFile.toString().replace('\\', '/');
                        if (!usedKeys.add(storedKey) || attachmentRepository.existsByFileKey(storedKey)) {
                            throw new IllegalArgumentException("Attachment has already been used");
                        }
                        String mimeType = contentTypeFromPath(storedFile);
                        var dimensions = ImageUploadMetadata.inspectStored(storedFile, mimeType);
                        mediaThumbnails.afterCommit(storedFile);
                        return GroupMessageAttachment.builder()
                            .messageId(messageId)
                            .fileKey(storedKey)
                            .fileName(sanitizeDisplayName(dto.getFileName()))
                            .mimeType(mimeType)
                            .fileSize(fileSize(storedFile))
                            .thumbnailKey(null)
                            .width(dimensions.displayWidth())
                            .height(dimensions.displayHeight())
                            .build();
                    })
                    .collect(Collectors.toList());
            attachmentRepository.saveAll(attachments);
        }

        // Mark as read by sender
        GroupMessageRead read = GroupMessageRead.builder()
                .messageId(message.getId())
                .userId(currentUserId)
                .readAt(LocalDateTime.now())
                .build();
        readRepository.save(read);

        return buildMessageResponse(message, currentUserId);
    }

    @Transactional(readOnly = true)
    public Page<MessageResponse> getMessages(UUID groupId, Pageable pageable, UUID currentUserId) {
        // Validate user is member
        requireReadableGroup(groupId, currentUserId);

        Page<GroupMessage> messages = messageRepository.findByGroupIdAndDeletedAtIsNullOrderByCreatedAtDescIdDesc(groupId, pageable);
        return new PageImpl<>(buildMessageResponses(messages.getContent(), currentUserId), pageable, messages.getTotalElements());
    }

    public record ChatSummary(UUID groupId, String groupName, String groupAvatar, String groupType, long memberCount, UUID lastSenderId, UUID lastMessageId,
                              String lastMessagePreview, String lastMessageType, String lastMessageAt,
                              String lastSenderName, long unreadCount, boolean notificationEnabled) {}

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<ChatSummary> getChatSummary(UUID userId) {
        var previews = messageRepository.findChatPreviews(userId);
        if (previews.isEmpty()) return List.of();
        var counts = readRepository.countUnreadByGroups(previews.stream()
                .map(GroupMessageRepository.ChatPreview::getGroupId).toList(), userId).stream()
                .collect(Collectors.toMap(GroupMessageReadRepository.GroupUnread::getGroupId,
                        GroupMessageReadRepository.GroupUnread::getUnreadCount));
        return previews.stream().map(row -> new ChatSummary(row.getGroupId(), row.getGroupName(), row.getGroupAvatar(),
                row.getGroupType(), row.getMemberCount(), row.getLastSenderId(), row.getLastMessageId(), row.getLastMessagePreview(), row.getLastMessageType(), row.getLastMessageAt(),
                row.getLastMessageId() == null ? null : row.getLastSenderName(),
                counts.getOrDefault(row.getGroupId(), 0L), row.getNotificationEnabled())).toList();
    }

    @Transactional(readOnly = true)
    public HistoryCursor.Page<MessageResponse> getMessageHistory(UUID groupId, UUID userId, int size, String cursor) {
        requireReadableGroup(groupId, userId);
        HistoryCursor.validateSize(size);
        String scope = "chat:" + groupId;
        var point = HistoryCursor.decode(cursor, scope);
        var limit = PageRequest.ofSize(size + 1);
        var rows = point == null ? messageRepository.historyHead(groupId, limit)
                : messageRepository.historyBefore(groupId, point.createdAt(), point.id(), limit);
        return HistoryCursor.Page.slice(rows, size, scope, m -> new HistoryCursor(m.getCreatedAt(), m.getId()),
                page -> buildMessageResponses(page, userId));
    }

    @Transactional(readOnly = true)
    public MessageResponse getMessage(UUID groupId, UUID messageId, UUID currentUserId) {
        // Validate user is member
        requireReadableGroup(groupId, currentUserId);

        GroupMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found"));

        if (!message.getGroupId().equals(groupId)) {
            throw new ResourceNotFoundException("Message does not belong to this group");
        }

        if (message.getDeletedAt() != null) {
            throw new ResourceNotFoundException("Message has been deleted");
        }

        return buildMessageResponse(message, currentUserId);
    }

    @Transactional
    public MessageResponse updateMessage(UUID groupId, UUID messageId, UpdateMessageRequest request, UUID currentUserId) {
        requireActiveGroup(lockGroupForWrite(groupId, currentUserId));
        GroupMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found"));

        if (!message.getGroupId().equals(groupId)) {
            throw new ResourceNotFoundException("Message does not belong to this group");
        }

        if (!message.getSenderId().equals(currentUserId)) {
            throw new ResourceNotFoundException("You can only update your own messages");
        }

        if (message.getDeletedAt() != null) {
            throw new ResourceNotFoundException("Message has been deleted");
        }

        if (Boolean.TRUE.equals(message.getIsRecalled())) {
            throw new IllegalArgumentException("Cannot edit recalled message");
        }

        message.setContent(request.getContent());
        message.setUpdatedAt(LocalDateTime.now());

        message = messageRepository.save(message);
        return buildMessageResponse(message, currentUserId);
    }

    @Transactional
    public MessageResponse recallMessage(UUID groupId, UUID messageId, UUID currentUserId) {
        requireActiveGroup(lockGroupForWrite(groupId, currentUserId));
        GroupMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found"));

        if (!message.getGroupId().equals(groupId)) {
            throw new ResourceNotFoundException("Message does not belong to this group");
        }

        if (!message.getSenderId().equals(currentUserId)) {
            throw new ResourceNotFoundException("You can only recall your own messages");
        }

        if (message.getDeletedAt() != null) {
            throw new ResourceNotFoundException("Message has been deleted");
        }

        message.setIsRecalled(true);
        message.setContent("Tin nhắn đã bị thu hồi");
        message.setUpdatedAt(LocalDateTime.now());

        // Delete attachments for recalled message
        List<GroupMessageAttachment> attachments = attachmentRepository.findByMessageId(message.getId());
        if (attachments != null && !attachments.isEmpty()) {
            attachmentRepository.deleteAll(attachments);
        }

        message = messageRepository.save(message);
        return buildMessageResponse(message, currentUserId);
    }

    @Transactional
    public MessageResponse reactToMessage(UUID groupId, UUID messageId, String reaction, UUID currentUserId) {
        requireActiveGroup(lockGroupForWrite(groupId, currentUserId));
        if (reaction == null || reaction.isBlank() || reaction.length() > 16) {
            throw new IllegalArgumentException("Invalid reaction");
        }

        GroupMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found"));

        if (!message.getGroupId().equals(groupId)) {
            throw new ResourceNotFoundException("Message does not belong to this group");
        }

        if (message.getDeletedAt() != null) {
            throw new ResourceNotFoundException("Message has been deleted");
        }

        // Check if existing reaction by this user
        var existing = reactionRepository.findByMessageIdAndUserId(messageId, currentUserId);
        if (existing.isPresent()) {
            if (existing.get().getReaction().equals(reaction)) {
                // If same reaction clicked again, toggle off (remove)
                reactionRepository.delete(existing.get());
            } else {
                // Change reaction
                existing.get().setReaction(reaction);
                reactionRepository.save(existing.get());
            }
        } else {
            // New reaction
            var react = com.finance.finance.modules.group.entity.GroupMessageReaction.builder()
                    .messageId(messageId)
                    .userId(currentUserId)
                    .reaction(reaction)
                    .build();
            reactionRepository.save(react);
        }

        return buildMessageResponse(message, currentUserId);
    }

    @Transactional
    public void deleteMessage(UUID groupId, UUID messageId, UUID currentUserId) {
        requireActiveGroup(lockGroupForWrite(groupId, currentUserId));
        GroupMessage message = messageRepository.findById(messageId)
                .orElseThrow(() -> new ResourceNotFoundException("Message not found"));

        if (!message.getGroupId().equals(groupId)) {
            throw new ResourceNotFoundException("Message does not belong to this group");
        }

        if (!message.getSenderId().equals(currentUserId)) {
            throw new ResourceNotFoundException("You can only delete your own messages");
        }

        // Soft delete
        message.setDeletedAt(LocalDateTime.now());
        messageRepository.save(message);
    }

    @Transactional
    public void markAsRead(UUID groupId, MarkMessagesReadRequest request, UUID currentUserId) {
        requireActiveGroup(lockGroupForWrite(groupId, currentUserId));
        List<UUID> ids = request.getMessageIds().stream().distinct().toList();
        if (messageRepository.countByGroupIdAndDeletedAtIsNullAndIdIn(groupId, ids) != ids.size()) {
            throw new ResourceNotFoundException("A message was not found in this group");
        }
        readRepository.insertReads(groupId, currentUserId, ids);
    }

    @Transactional(readOnly = true)
    public long getUnreadCount(UUID groupId, UUID currentUserId) {
        requireReadableGroup(groupId, currentUserId);
        return readRepository.countUnreadByGroupIdAndUserId(groupId, currentUserId);
    }

    private void validateMessage(UUID groupId, SendMessageRequest request) {
        MessageType type = request.getMessageType();
        if (type == null || type == MessageType.SYSTEM) {
            throw new BusinessException("Message type is not permitted", "MESSAGE_TYPE_FORBIDDEN", HttpStatus.FORBIDDEN);
        }
        boolean hasAttachments = request.getAttachments() != null && !request.getAttachments().isEmpty();
        if (type == MessageType.TEXT && !hasAttachments && (request.getContent() == null || request.getContent().isBlank())) {
            throw new IllegalArgumentException("Message content is required");
        }
        if (type == MessageType.IMAGE && !hasAttachments) {
            throw new IllegalArgumentException("An image attachment is required");
        }
        if ((type == MessageType.EXPENSE_CARD) != (request.getExpenseId() != null)) {
            throw new IllegalArgumentException("Expense ID is required only for expense cards");
        }
        if (request.getExpenseId() != null) {
            // Same membership policy as GroupExpenseService.getExpense.
            expenseRepository.findByIdAndNotDeleted(request.getExpenseId())
                    .filter(expense -> groupId.equals(expense.getGroupId()))
                    .orElseThrow(() -> new ResourceNotFoundException("Expense not found in this group"));
        }
        if (request.getReplyToMessageId() != null) {
            messageRepository.findByIdAndNotDeleted(request.getReplyToMessageId())
                    .filter(message -> groupId.equals(message.getGroupId()))
                    .orElseThrow(() -> new ResourceNotFoundException("Reply message not found in this group"));
        }
        if (request.getMentionedUserIds() != null && request.getMentionedUserIds().stream().distinct()
                .anyMatch(userId -> !groupMemberRepository.existsByGroup_IdAndUser_Id(groupId, userId))) {
            throw new ResourceNotFoundException("Mentioned user is not a member of this group");
        }
    }

    private String hashPayload(SendMessageRequest request) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(objectMapper.writeValueAsBytes(request)));
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalArgumentException("Invalid message payload", ex);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private void requireReadableGroup(UUID groupId, UUID userId) {
        requireMember(groupId, userId);
        groupRepository.findByIdAndNotDeleted(groupId).orElseThrow(this::groupNotFound);
    }

    private Group lockGroupForWrite(UUID groupId, UUID userId) {
        requireMember(groupId, userId);
        Group group = groupRepository.findByIdForUpdate(groupId).orElseThrow(this::groupNotFound);
        requireMember(groupId, userId);
        return group;
    }

    private void requireMember(UUID groupId, UUID userId) {
        if (!groupMemberRepository.existsByGroup_IdAndUser_Id(groupId, userId)) throw groupNotFound();
    }

    private ResourceNotFoundException groupNotFound() {
        return new ResourceNotFoundException("Group not found");
    }

    private void requireActiveGroup(Group group) {
        if (group.getStatus() != GroupStatus.ACTIVE) {
            throw new BusinessException("Group is read-only", "GROUP_READ_ONLY", HttpStatus.CONFLICT);
        }
    }

    private MessageResponse buildMessageResponse(GroupMessage message, UUID viewerId) {
        return buildMessageResponses(List.of(message), viewerId).getFirst();
    }

    private List<MessageResponse> buildMessageResponses(List<GroupMessage> messages, UUID viewerId) {
        if (messages.isEmpty()) return List.of();
        var ids = messages.stream().map(GroupMessage::getId).toList();
        var attachments = attachmentRepository.findByMessageIdIn(ids).stream()
                .collect(Collectors.groupingBy(GroupMessageAttachment::getMessageId));
        var reads = readRepository.findByMessageIdIn(ids).stream()
                .collect(Collectors.groupingBy(GroupMessageRead::getMessageId,
                        Collectors.mapping(GroupMessageRead::getUserId, Collectors.toList())));
        var reactionRows = reactionRepository.findByMessageIdIn(ids);
        var reactions = reactionRows.stream().collect(Collectors.groupingBy(GroupMessageReaction::getMessageId));
        var userIds = new HashSet<UUID>();
        messages.forEach(message -> userIds.add(message.getSenderId()));
        reactionRows.forEach(reaction -> userIds.add(reaction.getUserId()));
        var users = userRepository.findAllById(userIds).stream().collect(Collectors.toMap(User::getId, user -> user));
        return messages.stream().map(message -> toMessageResponse(message, viewerId,
                attachments.getOrDefault(message.getId(), List.of()), reads.getOrDefault(message.getId(), List.of()),
                reactions.getOrDefault(message.getId(), List.of()), users)).toList();
    }

    private MessageResponse toMessageResponse(GroupMessage message, UUID viewerId,
            List<GroupMessageAttachment> attachments, List<UUID> readByUserIds,
            List<GroupMessageReaction> reactions, Map<UUID, User> users) {
        var user = users.get(message.getSenderId());
        var senderSummary = user == null ? null : MessageResponse.SenderSummary.builder()
                .id(user.getId()).fullName(displayName(user)).displayName(user.getUsername())
                .avatarKey(user.getAvatarUrl()).build();
        var reactionSummaries = reactions.stream().map(reaction -> MessageResponse.ReactionSummary.builder()
                .reaction(reaction.getReaction()).userId(reaction.getUserId())
                .userName(displayName(users.get(reaction.getUserId()))).build()).toList();

        boolean isEdited = message.getUpdatedAt() != null
                && message.getCreatedAt() != null
                && java.time.Duration.between(message.getCreatedAt(), message.getUpdatedAt()).getSeconds() > 2;

        return MessageResponse.builder()
                .id(message.getId())
                .groupId(message.getGroupId())
                .senderId(message.getSenderId())
                .sender(senderSummary)
                .messageType(message.getMessageType().name())
                .content(message.getContent())
                .replyToMessageId(message.getReplyToMessageId())
                .expenseId(message.getExpenseId())
                .mentionedUserIds(deserializeMentions(message.getMentionedUserIds()))
                .attachments(attachments.stream()
                        .map(att -> MessageResponse.AttachmentSummary.builder()
                                .id(att.getId())
                                .fileKey(attachmentUrlSigner.createUrl(message.getGroupId(), att.getId(), viewerId))
                                .fileName(att.getFileName())
                                .mimeType(att.getMimeType())
                                .fileSize(att.getFileSize())
                                .thumbnailKey(thumbnailUrl(message.getGroupId(), att, viewerId))
                                .width(att.getWidth())
                                .height(att.getHeight())
                                .build())
                        .collect(Collectors.toList()))
                .readByCount(readByUserIds.size())
                .readByUserIds(readByUserIds)
                .reactions(reactionSummaries)
                .isEdited(isEdited && !Boolean.TRUE.equals(message.getIsRecalled()))
                .isRecalled(Boolean.TRUE.equals(message.getIsRecalled()))
                .createdAt(message.getCreatedAt())
                .updatedAt(message.getUpdatedAt())
                .deletedAt(message.getDeletedAt())
                .build();
    }

    private String displayName(User user) {
        if (user == null) return "Thành viên";
        return user.getFullName() != null ? user.getFullName()
                : (user.getUsername() != null ? user.getUsername() : user.getEmail());
    }

    private String thumbnailUrl(UUID groupId, GroupMessageAttachment attachment, UUID viewer) {
        String stored = attachment.getFileKey();
        if (stored == null) return null;
        String filename = stored.substring(stored.lastIndexOf('/') + 1);
        if (!filename.matches("[A-Za-z0-9_.-]+") || filename.contains("..")) return null;
        Path source = Paths.get(ATTACHMENT_UPLOAD_DIR).resolve(filename);
        return mediaThumbnails.previewAvailable(source)
                ? attachmentUrlSigner.createUrl(groupId, attachment.getId(), viewer, true) : null;
    }

    @Transactional(readOnly = true)
    public AttachmentDownload getAttachmentResource(
            UUID groupId, UUID attachmentId, UUID signedViewer, UUID authenticatedViewer, long expires, String signature) {
        return getAttachmentResource(groupId, attachmentId, signedViewer, authenticatedViewer, expires, signature, false);
    }

    @Transactional(readOnly = true)
    public AttachmentDownload getAttachmentResource(
            UUID groupId, UUID attachmentId, UUID signedViewer, UUID authenticatedViewer, long expires,
            String signature, boolean thumbnail) {
        boolean signed = thumbnail
                ? attachmentUrlSigner.isValid(groupId, attachmentId, signedViewer, expires, signature, true)
                : attachmentUrlSigner.isValid(groupId, attachmentId, signedViewer, expires, signature);
        if (!signed) {
            throw new ResourceNotFoundException("Attachment not found");
        }

        UUID viewer = signedViewer != null ? signedViewer : authenticatedViewer;
        if (viewer == null || (authenticatedViewer != null && !authenticatedViewer.equals(viewer))) {
            throw new ResourceNotFoundException("Attachment not found");
        }
        requireReadableGroup(groupId, viewer);

        GroupMessageAttachment attachment = attachmentRepository.findById(attachmentId)
                .orElseThrow(() -> new ResourceNotFoundException("Attachment not found"));
        messageRepository.findByIdAndNotDeleted(attachment.getMessageId())
                .filter(item -> groupId.equals(item.getGroupId()) && !Boolean.TRUE.equals(item.getIsRecalled()))
                .orElseThrow(() -> new ResourceNotFoundException("Attachment not found"));

        try {
            Path root = Paths.get(ATTACHMENT_UPLOAD_DIR).toAbsolutePath().normalize();
            String storedName = Paths.get(attachment.getFileKey()).getFileName().toString();
            Path filePath = root.resolve(storedName).normalize();
            if (!filePath.startsWith(root)) {
                throw new ResourceNotFoundException("Attachment not found");
            }
            Path served = thumbnail ? MediaThumbnails.existing(filePath).orElse(null) : filePath;
            if (served == null || !Files.isRegularFile(served, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                throw new ResourceNotFoundException("Attachment not found");
            }
            Resource resource = new UrlResource(served.toUri());
            if (!resource.exists() || !resource.isReadable()) {
                throw new ResourceNotFoundException("Attachment not found");
            }
            String type = thumbnail ? contentTypeFromPath(served) : attachment.getMimeType();
            String displayName = thumbnail ? ("image/png".equals(type) ? "preview.png" : "preview.jpg")
                    : attachment.getFileName();
            return new AttachmentDownload(resource, displayName, type);
        } catch (ResourceNotFoundException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Group attachment read failure ({})", e.getClass().getSimpleName());
            throw new ResourceNotFoundException("Attachment not found");
        }
    }

    private Path resolvePendingAttachment(UUID groupId, UUID userId, String fileKey) {
        if (fileKey == null || fileKey.isBlank()) {
            throw new IllegalArgumentException("Attachment key is missing");
        }
        Path root = Paths.get(ATTACHMENT_UPLOAD_DIR).toAbsolutePath().normalize();
        String storedName = Paths.get(fileKey).getFileName().toString();
        Path candidate = root.resolve(storedName).normalize();
        if (!candidate.startsWith(root)
                || !storedName.startsWith(groupId + "_" + userId + "_")
                || !Files.isRegularFile(candidate, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalArgumentException("Attachment is unavailable for this group");
        }
        return Paths.get(ATTACHMENT_UPLOAD_DIR).resolve(storedName);
    }

    private String sanitizeDisplayName(String name) {
        String safe = name == null || name.isBlank() ? "image" : name.replace('\\', '/');
        safe = safe.substring(safe.lastIndexOf('/') + 1).replaceAll("[\\r\\n\\u0000]", "_");
        return safe.length() > 255 ? safe.substring(safe.length() - 255) : safe;
    }

    private String contentTypeFromPath(Path path) {
        String name = path.getFileName().toString().toLowerCase(java.util.Locale.ROOT);
        if (name.endsWith(".jpg")) return "image/jpeg";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".gif")) return "image/gif";
        if (name.endsWith(".webp")) return "image/webp";
        throw new IllegalArgumentException("Attachment type is not allowed");
    }

    private long fileSize(Path path) {
        try {
            return Files.size(path);
        } catch (IOException e) {
            throw new IllegalArgumentException("Attachment is unavailable", e);
        }
    }

    public record AttachmentDownload(Resource resource, String fileName, String contentType) {
    }

    private String serializeMentions(List<UUID> mentionedUserIds) {
        if (mentionedUserIds == null || mentionedUserIds.isEmpty()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(mentionedUserIds);
        } catch (Exception e) {
            log.warn("Failed to serialize mentions: {}", e.getMessage());
            return null;
        }
    }

    private List<UUID> deserializeMentions(String mentionsJson) {
        if (mentionsJson == null || mentionsJson.isBlank()) {
            return new ArrayList<>();
        }
        try {
            return objectMapper.readValue(mentionsJson, 
                    objectMapper.getTypeFactory().constructCollectionType(List.class, UUID.class));
        } catch (Exception e) {
            log.warn("Failed to deserialize mentions: {}", e.getMessage());
            return new ArrayList<>();
        }
    }
}
