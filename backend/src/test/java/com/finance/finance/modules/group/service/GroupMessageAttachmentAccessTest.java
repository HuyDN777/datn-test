package com.finance.finance.modules.group.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.common.upload.FileUploadValidator;
import com.finance.finance.modules.group.entity.GroupMessage;
import com.finance.finance.modules.group.entity.GroupMessageAttachment;
import com.finance.finance.modules.group.exception.ResourceNotFoundException;
import com.finance.finance.modules.group.repository.GroupExpenseRepository;
import com.finance.finance.modules.group.repository.GroupMemberRepository;
import com.finance.finance.modules.group.repository.GroupMessageAttachmentRepository;
import com.finance.finance.modules.group.repository.GroupMessageReadRepository;
import com.finance.finance.modules.group.repository.GroupMessageReactionRepository;
import com.finance.finance.modules.group.repository.GroupMessageRepository;
import com.finance.finance.modules.group.repository.GroupRepository;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;
import java.util.UUID;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class GroupMessageAttachmentAccessTest {

    @Mock GroupMessageRepository messageRepository;
    @Mock GroupMessageAttachmentRepository attachmentRepository;
    @Mock GroupMessageReadRepository readRepository;
    @Mock GroupMessageReactionRepository reactionRepository;
    @Mock GroupMemberRepository groupMemberRepository;
    @Mock GroupExpenseRepository expenseRepository;
    @Mock UserRepository userRepository;
    @Mock GroupRepository groupRepository;
    @Mock NotificationService notificationService;
    @Mock ObjectMapper objectMapper;
    @Mock FileUploadValidator fileUploadValidator;
    @Mock AttachmentUrlSigner attachmentUrlSigner;

    @InjectMocks GroupMessageService service;

    @Test
    void typingDoesNotReadGroupStateForAnOutsider() {
        UUID group = UUID.randomUUID();
        UUID outsider = UUID.randomUUID();
        assertThrows(ResourceNotFoundException.class, () -> service.getTypingUsers(group, outsider));
        verify(groupRepository, never()).findByIdAndNotDeleted(group);
    }

    @Test
    void checksAllReceiptIdsBeforeWritingAny() {
        UUID group = UUID.randomUUID();
        UUID member = UUID.randomUUID();
        var ids = java.util.List.of(UUID.randomUUID(), UUID.randomUUID());
        when(groupMemberRepository.existsByGroup_IdAndUser_Id(group, member)).thenReturn(true);
        when(groupRepository.findByIdForUpdate(group)).thenReturn(Optional.of(
                com.finance.finance.modules.group.entity.Group.builder().id(group).build()));
        when(messageRepository.countByGroupIdAndDeletedAtIsNullAndIdIn(group, ids)).thenReturn(1L);

        assertThrows(ResourceNotFoundException.class, () -> service.markAsRead(group,
                new com.finance.finance.modules.group.dto.request.MarkMessagesReadRequest(ids), member));
        verify(readRepository, never()).insertReads(group, member, ids);
    }

    @Test
    void rejectsMissingOrInvalidSignatureBeforeDatabaseLookup() {
        UUID groupId = UUID.randomUUID();
        UUID attachmentId = UUID.randomUUID();
        when(attachmentUrlSigner.isValid(groupId, attachmentId, null, 1L, "bad")).thenReturn(false);

        assertThrows(ResourceNotFoundException.class,
                () -> service.getAttachmentResource(groupId, attachmentId, null, null, 1L, "bad"));

        verify(attachmentRepository, never()).findById(attachmentId);
    }

    @Test
    void rejectsSignedViewerAfterRemovalBeforeLoadingTheAttachment() {
        UUID group = UUID.randomUUID();
        UUID attachment = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        when(attachmentUrlSigner.isValid(group, attachment, viewer, 999L, "valid")).thenReturn(true);

        assertThrows(ResourceNotFoundException.class,
                () -> service.getAttachmentResource(group, attachment, viewer, null, 999L, "valid"));
        verify(attachmentRepository, never()).findById(attachment);
    }

    @Test
    void thumbnailAlsoChecksCurrentMembershipBeforeLoadingAttachment() {
        UUID group = UUID.randomUUID();
        UUID attachment = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        when(attachmentUrlSigner.isValid(group, attachment, viewer, 999L, "valid", true)).thenReturn(true);
        assertThrows(ResourceNotFoundException.class,
                () -> service.getAttachmentResource(group, attachment, viewer, null, 999L, "valid", true));
        verify(attachmentRepository, never()).findById(attachment);
    }

    @Test
    void rejectsValidSignatureWhenAttachmentMessageBelongsToAnotherGroup() {
        UUID requestedGroupId = UUID.randomUUID();
        UUID actualGroupId = UUID.randomUUID();
        UUID attachmentId = UUID.randomUUID();
        UUID messageId = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        when(groupMemberRepository.existsByGroup_IdAndUser_Id(requestedGroupId, viewer)).thenReturn(true);
        when(groupRepository.findByIdAndNotDeleted(requestedGroupId)).thenReturn(Optional.of(
                com.finance.finance.modules.group.entity.Group.builder().id(requestedGroupId).build()));
        when(attachmentUrlSigner.isValid(requestedGroupId, attachmentId, viewer, 999L, "valid")).thenReturn(true);
        when(attachmentRepository.findById(attachmentId)).thenReturn(Optional.of(
                GroupMessageAttachment.builder().id(attachmentId).messageId(messageId).fileKey("secret.jpg").build()));
        when(messageRepository.findByIdAndNotDeleted(messageId)).thenReturn(Optional.of(
                GroupMessage.builder().id(messageId).groupId(actualGroupId).build()));

        assertThrows(ResourceNotFoundException.class,
                () -> service.getAttachmentResource(requestedGroupId, attachmentId, viewer, null, 999L, "valid"));
    }

    @Test
    void recallRevokesExistingSignedUrlsEvenIfAnAttachmentRowSurvives() throws Exception {
        UUID group = UUID.randomUUID();
        UUID attachment = UUID.randomUUID();
        UUID message = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        Path root = Files.createDirectories(Path.of("uploads", "group-messages"));
        Path source = Files.createTempFile(root, "recall-fixture-", ".jpg");
        try {
            when(groupMemberRepository.existsByGroup_IdAndUser_Id(group, viewer)).thenReturn(true);
            when(groupRepository.findByIdAndNotDeleted(group)).thenReturn(Optional.of(
                    com.finance.finance.modules.group.entity.Group.builder().id(group).build()));
            when(attachmentUrlSigner.isValid(group, attachment, viewer, 999L, "valid")).thenReturn(true);
            when(attachmentRepository.findById(attachment)).thenReturn(Optional.of(GroupMessageAttachment.builder()
                    .id(attachment).messageId(message).fileKey(source.getFileName().toString()).build()));
            when(messageRepository.findByIdAndNotDeleted(message)).thenReturn(Optional.of(
                    GroupMessage.builder().id(message).groupId(group).isRecalled(true).build()));

            assertThrows(ResourceNotFoundException.class,
                    () -> service.getAttachmentResource(group, attachment, viewer, null, 999L, "valid"));
        } finally {
            Files.deleteIfExists(source);
        }
    }
}
