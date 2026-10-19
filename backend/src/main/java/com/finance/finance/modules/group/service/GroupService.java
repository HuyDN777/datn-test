package com.finance.finance.modules.group.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.common.enums.ActivityType;
import com.finance.finance.common.enums.GroupStatus;
import com.finance.finance.common.enums.GroupType;
import com.finance.finance.common.enums.MemberRole;
import com.finance.finance.common.enums.GroupExpensePurpose;
import com.finance.finance.common.enums.ContributionPeriodStatus;
import com.finance.finance.common.enums.FundReimbursementStatus;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.group.dto.request.*;
import com.finance.finance.modules.group.dto.response.*;
import com.finance.finance.modules.group.entity.Group;
import com.finance.finance.modules.group.entity.GroupActivity;
import com.finance.finance.modules.group.entity.GroupMember;
import com.finance.finance.modules.group.repository.*;
import com.finance.finance.modules.group.exception.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class GroupService {

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupExpenseRepository groupExpenseRepository;
    private final GroupSettlementRepository groupSettlementRepository;
    private final ChildWalletRepository childWalletRepository;
    private final GroupMessageReadRepository groupMessageReadRepository;
    private final GroupActivityRepository groupActivityRepository;
    private final ExpenseSplitRepository expenseSplitRepository;
    private final com.finance.finance.modules.user.repository.UserRepository userRepository;
    private final com.finance.finance.modules.group.repository.GroupInvitationRepository invitationRepository;
    private final com.finance.finance.modules.notification.service.NotificationService notificationService;
    private final GroupFundRepository groupFundRepository;
    private final GroupFinanceConfigRepository groupFinanceConfigRepository;
    private final ContributionPeriodRepository contributionPeriodRepository;
    private final FundReimbursementRepository fundReimbursementRepository;
    private final MemberContributionObligationRepository memberContributionObligationRepository;
    private final GroupFundContributionRepository groupFundContributionRepository;
    private final com.finance.finance.common.service.EmailService emailService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private SystemAuditService systemAuditService;
    private final com.fasterxml.jackson.databind.ObjectMapper objectMapper;

    // ==================== Groups Management ====================

    @Transactional
    public GroupResponse createGroup(CreateGroupRequest request, UUID currentUserId) {
        // Validate group type
        GroupType groupType = GroupType.valueOf(request.getGroupType());

        // Create group
        Group group = Group.builder()
                .name(request.getName())
                .description(request.getDescription())
                .groupType(groupType)
                .baseCurrency(request.getBaseCurrency())
                .avatarKey(request.getAvatarKey())
                .ownerId(currentUserId)
                .status(GroupStatus.ACTIVE)
                .settings(serializeSettings(request.getSettings()))
                .build();

        group = groupRepository.save(group);

        // Every group starts with an empty shared fund. It is intentionally not
        // a user's account, so other members never gain access to private wallets.
        groupFundRepository.save(com.finance.finance.modules.group.entity.GroupFund.builder()
                .groupId(group.getId())
                .currency(group.getBaseCurrency())
                .build());

        boolean memberSplits = groupType == GroupType.ROOMMATE || groupType == GroupType.TRAVEL;
        groupFinanceConfigRepository.save(com.finance.finance.modules.group.entity.GroupFinanceConfig.builder()
                .groupId(group.getId()).useSharedFund(true).useContributionPeriods(true)
                .allowMemberSplits(memberSplits).allowDebtSimplification(memberSplits)
                .allowFundReimbursements(true).build());

        // Add creator as owner member
        GroupMember ownerMember = GroupMember.builder()
                .groupId(group.getId())
                .userId(currentUserId)
                .role(MemberRole.OWNER)
                .build();

        groupMemberRepository.save(ownerMember);

        // Log activity
        logActivity(group.getId(), currentUserId, ActivityType.GROUP_UPDATED, 
                   "Created group: " + group.getName(), null);

        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GROUP_CREATED)
                    .actorId(currentUserId)
                    .groupId(group.getId())
                    .resourceType("GROUP")
                    .resourceId(group.getId())
                    .newValues(Map.of("groupType", group.getGroupType().name(), "currency", group.getBaseCurrency()))
                    .build());
        }

        return buildGroupResponse(group);
    }

    @Transactional(readOnly = true)
    public Page<GroupResponse> getGroups(Pageable pageable, UUID currentUserId) {
        Page<Group> groups = groupRepository.findByUserId(currentUserId, pageable);
        if (!groups.hasContent()) return groups.map(g -> buildGroupResponse(g, currentUserId, 0));
        var unread = groupMessageReadRepository.countUnreadByGroups(groups.getContent().stream().map(Group::getId).toList(),
                currentUserId).stream().collect(java.util.stream.Collectors.toMap(
                GroupMessageReadRepository.GroupUnread::getGroupId, GroupMessageReadRepository.GroupUnread::getUnreadCount));
        return groups.map(g -> buildGroupResponse(g, currentUserId, unread.getOrDefault(g.getId(), 0L)));
    }

    @Transactional(readOnly = true)
    public GroupDetailResponse getGroupDetail(UUID groupId, UUID currentUserId) {
        Group group = findGroupOrThrow(groupId);
        // Authorize before inspecting group-specific state so a non-member
        // cannot infer the group type, capacity, or invitation count.
        validateMemberAccess(groupId, currentUserId);

        // Capacity is enforced in inviteMember and acceptInvitation, not when a member reads their group.
        return buildGroupDetailResponse(group, currentUserId);
    }

    @Transactional
    public GroupResponse updateGroup(UUID groupId, UpdateGroupRequest request, UUID currentUserId) {
        Group group = findGroupOrThrow(groupId);
        validateAdminOrOwner(groupId, currentUserId);

        // Update fields
        if (request.getName() != null) {
            group.setName(request.getName());
        }
        if (request.getDescription() != null) {
            group.setDescription(request.getDescription());
        }
        if (request.getAvatarKey() != null) {
            group.setAvatarKey(request.getAvatarKey());
        }
        if (request.getSettings() != null) {
            group.setSettings(serializeSettings(request.getSettings()));
        }

        group = groupRepository.save(group);

        // Log activity
        logActivity(groupId, currentUserId, ActivityType.GROUP_UPDATED, 
                   "Updated group settings", null);

        return buildGroupResponse(group);
    }

    @Transactional
    public GroupResponse archiveGroup(UUID groupId, UUID currentUserId) {
        Group group = findGroupOrThrow(groupId);
        validateOwnerAccess(groupId, currentUserId);

        group.setStatus(GroupStatus.ARCHIVED);
        group = groupRepository.save(group);

        logActivity(groupId, currentUserId, ActivityType.GROUP_UPDATED, 
                   "Archived group", null);
        
        return buildGroupResponse(group);
    }

    @Transactional
    public GroupResponse unarchiveGroup(UUID groupId, UUID currentUserId) {
        Group group = findGroupOrThrow(groupId);
        validateOwnerAccess(groupId, currentUserId);

        group.setStatus(GroupStatus.ACTIVE);
        group = groupRepository.save(group);

        logActivity(groupId, currentUserId, ActivityType.GROUP_UPDATED, 
                   "Unarchived group", null);
        
        return buildGroupResponse(group);
    }

    @Transactional
    public void deleteGroup(UUID groupId, UUID currentUserId) {
        Group group = findGroupOrThrow(groupId);
        validateOwnerAccess(groupId, currentUserId);

        var fund = groupFundRepository.findByGroupId(groupId).orElse(null);
        if (fund != null && fund.getBalance().signum() != 0) {
            throw new IllegalStateException("Không thể xóa nhóm khi quỹ vẫn còn số dư");
        }
        if (contributionPeriodRepository.findFirstByGroupIdAndStatus(groupId, ContributionPeriodStatus.ACTIVE).isPresent()) {
            throw new IllegalStateException("Không thể xóa nhóm khi còn kỳ đóng quỹ đang hoạt động");
        }
        if (groupSettlementRepository.countPendingByGroupId(groupId) > 0) {
            throw new IllegalStateException("Không thể xóa nhóm khi còn thanh toán đang chờ xác nhận");
        }
        if (fundReimbursementRepository.existsByGroupIdAndStatusIn(groupId,
                List.of(FundReimbursementStatus.PENDING, FundReimbursementStatus.PARTIAL))) {
            throw new IllegalStateException("Không thể xóa nhóm khi quỹ còn nghĩa vụ hoàn trả");
        }
        if (groupMemberRepository.findByGroupId(groupId).stream()
                .anyMatch(member -> calculateMemberBalance(groupId, member.getUserId()).signum() != 0)) {
            throw new IllegalStateException("Không thể xóa nhóm khi công nợ thành viên chưa cân bằng");
        }

        // Soft delete
        group.setDeletedAt(LocalDateTime.now());
        groupRepository.save(group);
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GROUP_DELETED)
                    .actorId(currentUserId)
                    .groupId(groupId)
                    .resourceType("GROUP")
                    .resourceId(groupId)
                    .build());
        }
    }

    @Transactional
    public void leaveGroup(UUID groupId, UUID currentUserId) {
        groupRepository.findByIdForUpdate(groupId)
                .orElseThrow(() -> new ResourceNotFoundException("Group not found"));
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, currentUserId)
                .orElseThrow(() -> new ResourceNotFoundException("Bạn không phải là thành viên của nhóm"));

        if (member.getRole() == MemberRole.OWNER) {
            throw new IllegalStateException("Trưởng nhóm không thể rời nhóm. Hãy chuyển quyền trưởng nhóm hoặc giải tán nhóm.");
        }

        BigDecimal balance = calculateMemberBalance(groupId, currentUserId);
        if (balance != null && balance.abs().compareTo(BigDecimal.ZERO) > 0) {
            throw new IllegalStateException("Bạn còn số dư chưa quyết toán trong nhóm, vui lòng thanh toán trước khi rời nhóm.");
        }

        validateNoOpenFundObligations(groupId, currentUserId);

        groupMemberRepository.delete(member);

        logActivity(groupId, currentUserId, ActivityType.MEMBER_LEFT,
                "Thành viên tự rời nhóm", Map.of("userId", currentUserId.toString()));
    }

    private void validateNoOpenFundObligations(UUID groupId, UUID memberId) {
        contributionPeriodRepository.findFirstByGroupIdAndStatus(groupId, ContributionPeriodStatus.ACTIVE)
                .flatMap(period -> memberContributionObligationRepository.findByPeriodIdAndUserId(period.getId(), memberId))
                .ifPresent(obligation -> {
                    BigDecimal confirmed = groupFundContributionRepository
                            .sumConfirmedByPeriodAndUser(obligation.getPeriodId(), memberId);
                    if (!obligation.isExempt() && confirmed.compareTo(obligation.getRequiredAmount()) < 0) {
                        throw new IllegalStateException("Thành viên còn nghĩa vụ đóng quỹ chưa hoàn tất");
                    }
                });
        if (fundReimbursementRepository.existsByGroupIdAndBeneficiaryUserIdAndStatusIn(groupId, memberId,
                List.of(FundReimbursementStatus.PENDING, FundReimbursementStatus.PARTIAL))) {
            throw new IllegalStateException("Thành viên còn khoản ứng chưa được hoàn đủ");
        }
    }

    // ==================== Members Management ====================

    @Transactional
    public com.finance.finance.modules.group.dto.response.GroupInvitationResponse inviteMember(UUID groupId, AddMemberRequest request, UUID currentUserId) {
        validateAdminOrOwner(groupId, currentUserId);

        Group group = findGroupOrThrow(groupId);

        // Validation for COUPLE group: maximum 2 members
        if (group.getGroupType() == GroupType.COUPLE) {
            long memberCount = groupMemberRepository.countByGroupId(groupId);
            long pendingCount = invitationRepository.countByGroupIdAndStatus(groupId, com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING);
            if (memberCount + pendingCount >= 2) {
                throw new IllegalArgumentException("Nhóm cặp đôi chỉ có thể có tối đa 2 thành viên");
            }
        }

        // Check if user is already a member
        if (groupMemberRepository.existsByGroupIdAndUserId(groupId, request.getUserId())) {
            throw new IllegalArgumentException("Người dùng đã là thành viên của nhóm này");
        }

        // Check if there is already a pending invitation
        if (invitationRepository.existsByGroupIdAndInviteeIdAndStatus(
                groupId, request.getUserId(), com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING)) {
            throw new IllegalArgumentException("Đã gửi lời mời tham gia nhóm cho người này, đang chờ phản hồi");
        }

        MemberRole role = MemberRole.valueOf(request.getRole());

        com.finance.finance.modules.group.entity.GroupInvitation invitation = com.finance.finance.modules.group.entity.GroupInvitation.builder()
                .groupId(groupId)
                .inviterId(currentUserId)
                .inviteeId(request.getUserId())
                .role(role)
                .status(com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING)
                .build();

        invitation = invitationRepository.save(invitation);

        // Get inviter name
        String inviterName = userRepository.findById(currentUserId)
                .map(u -> u.getFullName() != null ? u.getFullName() : u.getUsername())
                .orElse("Một thành viên");

        // Send notification to invitee
        try {
            notificationService.createNotification(
                    request.getUserId(),
                    com.finance.finance.common.enums.NotificationType.GROUP_INVITATION,
                    com.finance.finance.common.enums.NotificationPriority.HIGH,
                    "Lời mời tham gia nhóm " + group.getName(),
                    inviterName + " đã mời bạn tham gia nhóm \"" + group.getName() + "\". Hãy vào mục Nhóm để xác nhận hoặc từ chối.",
                    "/groups?groupId=" + group.getId() + "&tab=MEMBERS",
                    "Xem lời mời"
            );
        } catch (Exception e) {
            log.warn("Failed to create invitation notification: {}", e.getMessage());
        }

        // Send email invitation to invitee
        try {
            userRepository.findById(request.getUserId()).ifPresent(invitee -> {
                if (invitee.getEmail() != null && !invitee.getEmail().isBlank()) {
                    emailService.sendGroupInvitationEmail(
                            invitee.getEmail(),
                            invitee.getFullName() != null && !invitee.getFullName().isBlank() ? invitee.getFullName() : invitee.getUsername(),
                            inviterName,
                            group.getName(),
                            role.name()
                    );
                }
            });
        } catch (Exception e) {
            log.warn("Failed to send invitation email: {}", e.getMessage());
        }

        // Log activity
        logActivity(groupId, currentUserId, ActivityType.MEMBER_JOINED,
                "Sent invitation to user", Map.of("userId", request.getUserId().toString()));

        return com.finance.finance.modules.group.dto.response.GroupInvitationResponse.builder()
                .id(invitation.getId())
                .groupId(group.getId())
                .groupName(group.getName())
                .groupType(group.getGroupType().name())
                .inviterId(currentUserId)
                .inviterName(inviterName)
                .inviteeId(request.getUserId())
                .role(role.name())
                .status(invitation.getStatus().name())
                .createdAt(invitation.getCreatedAt())
                .build();
    }

    @Transactional
    public MemberResponse acceptInvitation(UUID invitationId, UUID currentUserId) {
        com.finance.finance.modules.group.entity.GroupInvitation invitation = invitationRepository.findById(invitationId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy lời mời"));

        if (!invitation.getInviteeId().equals(currentUserId)) {
            throw new org.springframework.security.access.AccessDeniedException("Bạn không có quyền xử lý lời mời này");
        }

        if (invitation.getStatus() != com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING) {
            throw new IllegalStateException("Lời mời này không còn ở trạng thái chờ phản hồi");
        }

        Group group = findGroupOrThrow(invitation.getGroupId());
        if (group.getGroupType() == GroupType.COUPLE) {
            long memberCount = groupMemberRepository.countByGroupId(invitation.getGroupId());
            if (memberCount >= 2) {
                invitation.setStatus(com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.REJECTED);
                invitationRepository.save(invitation);
                throw new IllegalStateException("Nhóm cặp đôi đã đủ tối đa 2 thành viên");
            }
        }

        invitation.setStatus(com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.ACCEPTED);
        invitationRepository.save(invitation);

        // Add member to group
        if (!groupMemberRepository.existsByGroupIdAndUserId(invitation.getGroupId(), currentUserId)) {
            GroupMember member = GroupMember.builder()
                    .groupId(invitation.getGroupId())
                    .userId(currentUserId)
                    .role(invitation.getRole())
                    .build();
            groupMemberRepository.save(member);

            // Log activity
            logActivity(invitation.getGroupId(), currentUserId, ActivityType.MEMBER_JOINED,
                    "Accepted group invitation", Map.of("userId", currentUserId.toString()));

            // Notify inviter
            String memberName = userRepository.findById(currentUserId)
                    .map(u -> u.getFullName() != null ? u.getFullName() : u.getUsername())
                    .orElse("Thành viên");
            try {
                notificationService.createNotification(
                        invitation.getInviterId(),
                        com.finance.finance.common.enums.NotificationType.SYSTEM,
                        com.finance.finance.common.enums.NotificationPriority.NORMAL,
                        "Lời mời được chấp nhận",
                        memberName + " đã đồng ý tham gia nhóm \"" + group.getName() + "\"",
                        "/groups?groupId=" + group.getId() + "&tab=MEMBERS",
                        "Xem thành viên"
                );
            } catch (Exception e) {
                log.warn("Failed to notify inviter: {}", e.getMessage());
            }

            return buildMemberResponse(member);
        }

        return getMember(invitation.getGroupId(), currentUserId, currentUserId);
    }

    @Transactional
    public void rejectInvitation(UUID invitationId, UUID currentUserId) {
        com.finance.finance.modules.group.entity.GroupInvitation invitation = invitationRepository.findById(invitationId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy lời mời"));

        if (!invitation.getInviteeId().equals(currentUserId)) {
            throw new org.springframework.security.access.AccessDeniedException("Bạn không có quyền xử lý lời mời này");
        }

        if (invitation.getStatus() != com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING) {
            throw new IllegalStateException("Lời mời này không còn ở trạng thái chờ phản hồi");
        }

        invitation.setStatus(com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.REJECTED);
        invitationRepository.save(invitation);
    }

    @Transactional(readOnly = true)
    public List<GroupInvitationResponse> getSentPendingInvitations(UUID groupId, UUID currentUserId) {
        validateAdminOrOwner(groupId, currentUserId);
        Group group = findGroupOrThrow(groupId);
        String inviterName = userRepository.findById(currentUserId)
                .map(u -> u.getFullName() != null ? u.getFullName() : u.getUsername()).orElse("Thành viên");
        return invitationRepository.findByGroupIdAndStatusOrderByCreatedAtDesc(groupId,
                        com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING)
                .stream().map(inv -> {
                    var invitee = userRepository.findById(inv.getInviteeId()).orElse(null);
                    String inviteeName = invitee != null ? (invitee.getFullName() != null && !invitee.getFullName().isBlank() ? invitee.getFullName() : invitee.getUsername()) : "Người dùng";
                    String inviteeEmail = invitee != null ? invitee.getEmail() : null;
                    String inviteeAvatar = invitee != null ? invitee.getAvatarUrl() : null;

                    return GroupInvitationResponse.builder().id(inv.getId()).groupId(groupId)
                            .groupName(group.getName()).groupType(group.getGroupType().name()).inviterId(inv.getInviterId())
                            .inviterName(inviterName).inviteeId(inv.getInviteeId())
                            .inviteeName(inviteeName).inviteeEmail(inviteeEmail).inviteeAvatarUrl(inviteeAvatar)
                            .role(inv.getRole().name())
                            .status(inv.getStatus().name()).createdAt(inv.getCreatedAt()).build();
                }).toList();
    }

    @Transactional
    public void cancelInvitation(UUID groupId, UUID invitationId, UUID currentUserId) {
        validateAdminOrOwner(groupId, currentUserId);
        com.finance.finance.modules.group.entity.GroupInvitation invitation = invitationRepository.findById(invitationId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy lời mời"));
        if (!invitation.getGroupId().equals(groupId)) throw new IllegalArgumentException("Lời mời không thuộc nhóm này");
        if (invitation.getStatus() != com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING) {
            throw new IllegalArgumentException("Chỉ có thể hủy lời mời đang chờ phản hồi");
        }
        invitation.setStatus(com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.CANCELLED);
        invitationRepository.save(invitation);
    }

    @Transactional(readOnly = true)
    public List<com.finance.finance.modules.group.dto.response.GroupInvitationResponse> getPendingInvitations(UUID currentUserId) {
        List<com.finance.finance.modules.group.entity.GroupInvitation> list = invitationRepository.findByInviteeIdAndStatus(
                currentUserId, com.finance.finance.modules.group.entity.GroupInvitation.InvitationStatus.PENDING);

        return list.stream().map(inv -> {
            Group group = groupRepository.findById(inv.getGroupId()).orElse(null);
            String inviterName = userRepository.findById(inv.getInviterId())
                    .map(u -> u.getFullName() != null ? u.getFullName() : u.getUsername())
                    .orElse("Một thành viên");
            return com.finance.finance.modules.group.dto.response.GroupInvitationResponse.builder()
                    .id(inv.getId())
                    .groupId(inv.getGroupId())
                    .groupName(group != null ? group.getName() : "Nhóm")
                    .groupType(group != null ? group.getGroupType().name() : "OTHER")
                    .inviterId(inv.getInviterId())
                    .inviterName(inviterName)
                    .inviteeId(inv.getInviteeId())
                    .role(inv.getRole().name())
                    .status(inv.getStatus().name())
                    .createdAt(inv.getCreatedAt())
                    .build();
        }).collect(Collectors.toList());
    }


    @Transactional(readOnly = true)
    public List<MemberResponse> getMembers(UUID groupId, UUID currentUserId) {
        validateMemberAccess(groupId, currentUserId);

        List<GroupMember> members = groupMemberRepository.findByGroupId(groupId);
        return members.stream()
                .map(this::buildMemberResponse)
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public MemberResponse getMember(UUID groupId, UUID userId, UUID currentUserId) {
        validateMemberAccess(groupId, currentUserId);

        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                .orElseThrow(() -> new NoSuchElementException("Member not found"));

        return buildMemberResponse(member);
    }

    @Transactional
    public MemberResponse updateMember(UUID groupId, UUID userId, UpdateMemberRequest request, 
                                        UUID currentUserId) {
        validateOwnerAccess(groupId, currentUserId);

        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                .orElseThrow(() -> new NoSuchElementException("Member not found"));

        if (request.getRole() != null) {
            member.setRole(MemberRole.valueOf(request.getRole()));
        }
        if (request.getContributionRatio() != null) {
            member.setContributionRatio(request.getContributionRatio());
        }

        member = groupMemberRepository.save(member);

        // Log activity
        logActivity(groupId, currentUserId, ActivityType.MEMBER_ROLE_CHANGED, 
                   "Updated member role", Map.of("userId", userId.toString()));

        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GROUP_MEMBER_ROLE_CHANGED)
                    .actorId(currentUserId)
                    .subjectUserId(userId)
                    .groupId(groupId)
                    .resourceType("GROUP_MEMBER")
                    .resourceId(userId)
                    .newValues(Map.of("role", member.getRole().name()))
                    .build());
        }

        return buildMemberResponse(member);
    }

    @Transactional
    public void removeMember(UUID groupId, UUID userId, UUID currentUserId) {
        validateAdminOrOwner(groupId, currentUserId);

        groupRepository.findByIdForUpdate(groupId)
                .orElseThrow(() -> new ResourceNotFoundException("Group not found"));
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                .orElseThrow(() -> new ResourceNotFoundException("Member not found"));

        // Cannot remove owner
        if (member.getRole() == MemberRole.OWNER) {
            throw new ResourceNotFoundException("Cannot remove group owner");
        }

        // Check balance before removing
        BigDecimal balance = calculateMemberBalance(groupId, userId);
        if (balance.abs().compareTo(BigDecimal.ZERO) > 0) {
            throw new ResourceNotFoundException("Cannot remove member with unsettled balance");
        }
        validateNoOpenFundObligations(groupId, userId);

        groupMemberRepository.delete(member);

        // Log activity
        logActivity(groupId, currentUserId, ActivityType.MEMBER_LEFT, 
                   "Removed member from group", Map.of("userId", userId.toString()));

        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GROUP_MEMBER_REMOVED)
                    .actorId(currentUserId)
                    .subjectUserId(userId)
                    .groupId(groupId)
                    .resourceType("GROUP_MEMBER")
                    .resourceId(userId)
                    .build());
        }
    }

    // ==================== Helper Methods ====================

    private Group findGroupOrThrow(UUID groupId) {
        return groupRepository.findByIdAndNotDeleted(groupId)
                .orElseThrow(() -> new NoSuchElementException("Group not found"));
    }

    private void validateMemberAccess(UUID groupId, UUID userId) {
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, userId)) {
            throw new SecurityException("User is not a member of this group");
        }
    }

    private void validateAdminOrOwner(UUID groupId, UUID userId) {
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                .orElseThrow(() -> new SecurityException("User is not a member of this group"));
        
        if (member.getRole() != MemberRole.ADMIN && member.getRole() != MemberRole.OWNER) {
            throw new SecurityException("Insufficient permissions");
        }
    }

    private void validateOwnerAccess(UUID groupId, UUID userId) {
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, userId)
                .orElseThrow(() -> new SecurityException("User is not a member of this group"));
        
        if (member.getRole() != MemberRole.OWNER) {
            throw new SecurityException("Only group owner can perform this action");
        }
    }

    private BigDecimal calculateMemberBalance(UUID groupId, UUID userId) {
        // Calculate: total paid - total owed
        BigDecimal totalPaid = groupExpenseRepository.findByGroupId(groupId, Pageable.unpaged())
                .stream()
                .filter(expense -> expense.getPaidByUserId().equals(userId)
                        && expense.getFinancialPurpose() == GroupExpensePurpose.MEMBER_SPLIT
                        && expense.getDeletedAt() == null)
                .map(expense -> expense.getAmount())
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal totalOwed = expenseSplitRepository.sumByGroupIdAndUserId(groupId, userId);
        if (totalOwed == null) totalOwed = BigDecimal.ZERO;

        BigDecimal sent = groupSettlementRepository.sumConfirmedSentByGroupAndUser(groupId, userId);
        BigDecimal received = groupSettlementRepository.sumConfirmedReceivedByGroupAndUser(groupId, userId);
        return totalPaid.subtract(totalOwed).add(sent).subtract(received);
    }

    private void logActivity(UUID groupId, UUID userId, ActivityType activityType, 
                            String description, Map<String, Object> metadata) {
        GroupActivity activity = GroupActivity.builder()
                .groupId(groupId)
                .userId(userId)
                .activityType(activityType)
                .description(description)
                .metadata(serializeMetadata(metadata))
                .build();

        groupActivityRepository.save(activity);
    }

    private String serializeSettings(Object settings) {
        if (settings == null) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(settings);
        } catch (Exception e) {
            log.warn("Failed to serialize settings: {}", e.getMessage());
            return null;
        }
    }

    private String serializeMetadata(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(metadata);
        } catch (Exception e) {
            log.warn("Failed to serialize metadata: {}", e.getMessage());
            return null;
        }
    }

    @Transactional
    public void toggleGroupNotification(UUID groupId, UUID currentUserId, boolean enabled) {
        log.info("toggleGroupNotification - groupId: {}, userId: {}, enabled: {}", groupId, currentUserId, enabled);
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(groupId, currentUserId)
                .orElseThrow(() -> new ResourceNotFoundException("Thành viên không thuộc nhóm này"));
        member.setNotificationEnabled(enabled);
        groupMemberRepository.save(member);
    }

    private GroupResponse buildGroupResponse(Group group) {
        long memberCount = groupMemberRepository.countByGroupId(group.getId());

        return GroupResponse.builder()
                .id(group.getId())
                .name(group.getName())
                .description(group.getDescription())
                .groupType(group.getGroupType().name())
                .baseCurrency(group.getBaseCurrency())
                .avatarKey(group.getAvatarKey())
                .ownerId(group.getOwnerId())
                .status(group.getStatus().name())
                .memberCount((int) memberCount)
                .childWalletCount(0)
                .totalExpenses(BigDecimal.ZERO)
                .unreadMessageCount(0)
                .myRole(null)
                .myBalance(BigDecimal.ZERO)
                .lastActivityAt(group.getUpdatedAt())
                .createdAt(group.getCreatedAt())
                .updatedAt(group.getUpdatedAt())
                .version(group.getVersion())
                .build();
    }

    private GroupResponse buildGroupResponse(Group group, UUID currentUserId) {
        return buildGroupResponse(group, currentUserId,
                groupMessageReadRepository.countUnreadByGroupIdAndUserId(group.getId(), currentUserId));
    }

    private GroupResponse buildGroupResponse(Group group, UUID currentUserId, long unreadCount) {
        long memberCount = groupMemberRepository.countByGroupId(group.getId());
        long childWalletCount = childWalletRepository.countByGroupId(group.getId());
        BigDecimal totalExpenses = groupExpenseRepository.sumAmountByGroupId(group.getId());
        
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(group.getId(), currentUserId)
                .orElse(null);
        
        BigDecimal myBalance = calculateMemberBalance(group.getId(), currentUserId);

        return GroupResponse.builder()
                .id(group.getId())
                .name(group.getName())
                .description(group.getDescription())
                .groupType(group.getGroupType().name())
                .baseCurrency(group.getBaseCurrency())
                .avatarKey(group.getAvatarKey())
                .ownerId(group.getOwnerId())
                .status(group.getStatus().name())
                .memberCount((int) memberCount)
                .childWalletCount((int) childWalletCount)
                .totalExpenses(totalExpenses != null ? totalExpenses : BigDecimal.ZERO)
                .unreadMessageCount((int) unreadCount)
                .myRole(member != null ? member.getRole().name() : null)
                .myBalance(myBalance)
                .notificationEnabled(member != null ? Boolean.TRUE.equals(member.getNotificationEnabled()) : true)
                .lastActivityAt(group.getUpdatedAt())
                .createdAt(group.getCreatedAt())
                .updatedAt(group.getUpdatedAt())
                .version(group.getVersion())
                .build();
    }

    private GroupDetailResponse buildGroupDetailResponse(Group group, UUID currentUserId) {
        GroupResponse groupResponse = buildGroupResponse(group, currentUserId);
        
        BigDecimal totalSettlements = groupSettlementRepository.sumConfirmedAmountByGroupId(group.getId());
        
        GroupMember member = groupMemberRepository.findByGroupIdAndUserId(group.getId(), currentUserId)
                .orElse(null);
        
        List<String> permissions = getPermissions(member != null ? member.getRole() : null);

        return GroupDetailResponse.builder()
                .id(groupResponse.getId())
                .name(groupResponse.getName())
                .description(groupResponse.getDescription())
                .groupType(groupResponse.getGroupType())
                .baseCurrency(groupResponse.getBaseCurrency())
                .avatarKey(groupResponse.getAvatarKey())
                .ownerId(groupResponse.getOwnerId())
                .status(groupResponse.getStatus())
                .memberCount(groupResponse.getMemberCount())
                .childWalletCount(groupResponse.getChildWalletCount())
                .totalExpenses(groupResponse.getTotalExpenses())
                .totalSettlements(totalSettlements != null ? totalSettlements : BigDecimal.ZERO)
                .settings((CreateGroupRequest.GroupSettingsDto) deserializeSettings(group.getSettings()))
                .myRole(groupResponse.getMyRole())
                .myBalance(groupResponse.getMyBalance())
                .notificationEnabled(groupResponse.getNotificationEnabled())
                .myPermissions(permissions)
                .createdAt(groupResponse.getCreatedAt())
                .updatedAt(groupResponse.getUpdatedAt())
                .version(groupResponse.getVersion())
                .build();
    }

    private MemberResponse buildMemberResponse(GroupMember member) {
        BigDecimal balance = calculateMemberBalance(member.getGroupId(), member.getUserId());
        
        MemberResponse.UserSummary userSummary = userRepository.findById(member.getUserId())
                .map(u -> MemberResponse.UserSummary.builder()
                        .id(u.getId())
                        .fullName(u.getFullName() != null ? u.getFullName() : (u.getUsername() != null ? u.getUsername() : u.getEmail()))
                        .displayName(u.getUsername())
                        .email(u.getEmail())
                        .avatarKey(u.getAvatarUrl())
                        .build())
                .orElseGet(() -> MemberResponse.UserSummary.builder()
                        .id(member.getUserId())
                        .fullName("Thành viên")
                        .build());

        return MemberResponse.builder()
                .groupId(member.getGroupId())
                .userId(member.getUserId())
                .role(member.getRole().name())
                .childProfile(Boolean.TRUE.equals(member.getIsChildProfile()))
                .contributionRatio(member.getContributionRatio())
                .balance(balance)
                .joinedAt(member.getJoinedAt())
                .user(userSummary)
                .build();
    }

    private Object deserializeSettings(String settingsJson) {
        if (settingsJson == null || settingsJson.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(settingsJson, CreateGroupRequest.GroupSettingsDto.class);
        } catch (Exception e) {
            log.warn("Failed to deserialize settings: {}", e.getMessage());
            return null;
        }
    }

    private List<String> getPermissions(MemberRole role) {
        if (role == null) return List.of();
        
        List<String> permissions = new ArrayList<>();
        switch (role) {
            case OWNER:
                permissions.addAll(List.of("manage_members", "create_expenses", "manage_expenses",
                        "create_settlements", "manage_child_wallets", "send_messages", "delete_group"));
                break;
            case ADMIN:
                permissions.addAll(List.of("create_expenses", "manage_expenses",
                        "create_settlements", "manage_child_wallets", "send_messages"));
                break;
            case MEMBER:
                permissions.addAll(List.of("create_expenses", "create_settlements", "send_messages"));
                break;
        }
        return permissions;
    }
}
