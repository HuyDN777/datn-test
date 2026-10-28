package com.finance.finance.modules.group.controller;

import com.finance.finance.common.annotation.Idempotent;
import com.finance.finance.common.enums.ActivityType;
import com.finance.finance.common.enums.ChoreStatus;
import com.finance.finance.common.enums.CommentableType;
import com.finance.finance.common.enums.SpendRequestStatus;
import com.finance.finance.modules.group.dto.request.*;
import com.finance.finance.modules.group.dto.response.*;
import com.finance.finance.modules.group.service.*;
import com.finance.finance.modules.user.entity.User;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.Resource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/groups")
@RequiredArgsConstructor
@PreAuthorize("hasRole('USER')")
public class GroupController {

    private final GroupService groupService;
    private final GroupExpenseService expenseService;
    private final GroupSettlementService settlementService;
    private final CommentService commentService;
    private final GroupMessageService messageService;
    private final ChildWalletService childWalletService;
    private final ChildManagementService childManagementService;
    private final ChildDataSharingService childDataSharingService;
    private final GroupActivityService activityService;
    private final GroupFundService groupFundService;
    private final GroupFinanceConfigService financeConfigService;
    private final ContributionPeriodService contributionPeriodService;
    private final FundReimbursementService fundReimbursementService;

    // ============================================================
    // 1. GROUPS & MEMBERS MANAGEMENT (12 endpoints)
    // ============================================================

    @Idempotent(resourceType = "group")
    @PostMapping
    public ResponseEntity<GroupResponse> createGroup(
            @Valid @RequestBody CreateGroupRequest request,
            @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        GroupResponse response = groupService.createGroup(request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping
    public ResponseEntity<Page<GroupResponse>> getGroups(
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<GroupResponse> response = groupService.getGroups(pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/{groupId}/fund")
    public ResponseEntity<GroupFundResponse> getFund(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(groupFundService.getFund(groupId, currentUser.getId()));
    }

    @Idempotent(resourceType = "group-fund-contribution")
    @PostMapping("/{groupId}/fund/contributions")
    public ResponseEntity<GroupFundResponse> contributeToFund(
            @PathVariable UUID groupId, @Valid @RequestBody ContributeGroupFundRequest request,
            @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.status(HttpStatus.CREATED).body(groupFundService.contribute(groupId, request, currentUser.getId()));
    }

    @GetMapping("/{groupId}/fund/contributions")
    public ResponseEntity<List<com.finance.finance.modules.group.dto.response.GroupFundContributionResponse>> getFundContributions(
            @PathVariable UUID groupId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(groupFundService.getContributions(groupId, currentUser.getId()));
    }

    @GetMapping("/{groupId}/fund/monthly-statistics")
    public ResponseEntity<com.finance.finance.modules.group.dto.response.GroupMonthlyStatisticsResponse> getMonthlyStatistics(
            @PathVariable UUID groupId,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month,
            @AuthenticationPrincipal User currentUser) {
        java.time.LocalDate now = java.time.LocalDate.now();
        int targetYear = (year != null && year > 2000) ? year : now.getYear();
        int targetMonth = (month != null && month >= 1 && month <= 12) ? month : now.getMonthValue();
        return ResponseEntity.ok(groupFundService.getMonthlyStatistics(groupId, targetYear, targetMonth, currentUser.getId()));
    }

    @GetMapping("/{groupId}/finance-config")
    public ResponseEntity<GroupFinanceConfigResponse> getFinanceConfig(
            @PathVariable UUID groupId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(financeConfigService.get(groupId, currentUser.getId()));
    }

    @PutMapping("/{groupId}/finance-config")
    public ResponseEntity<GroupFinanceConfigResponse> updateFinanceConfig(
            @PathVariable UUID groupId, @Valid @RequestBody UpdateGroupFinanceConfigRequest request,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(financeConfigService.update(groupId, request, currentUser.getId()));
    }

    @Idempotent(resourceType = "contribution-period")
    @PostMapping("/{groupId}/contribution-periods")
    public ResponseEntity<ContributionPeriodResponse> createContributionPeriod(
            @PathVariable UUID groupId, @Valid @RequestBody CreateContributionPeriodRequest request,
            @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(contributionPeriodService.create(groupId, request, currentUser.getId()));
    }

    @GetMapping("/{groupId}/contribution-periods")
    public ResponseEntity<Page<ContributionPeriodResponse>> listContributionPeriods(
            @PathVariable UUID groupId, Pageable pageable, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(contributionPeriodService.list(groupId, pageable, currentUser.getId()));
    }

    @PostMapping("/{groupId}/contribution-periods/preview")
    public ResponseEntity<ContributionPeriodService.Preview> previewContributionPeriod(
            @PathVariable UUID groupId, @Valid @RequestBody CreateContributionPeriodRequest request,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(contributionPeriodService.preview(groupId, request, currentUser.getId()));
    }

    @GetMapping("/{groupId}/contribution-periods/active")
    public ResponseEntity<ContributionPeriodResponse> getActiveContributionPeriod(
            @PathVariable UUID groupId, @AuthenticationPrincipal User currentUser) {
        ContributionPeriodResponse response = contributionPeriodService.getActive(groupId, currentUser.getId());
        return response == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(response);
    }

    @GetMapping("/{groupId}/contribution-periods/{periodId}")
    public ResponseEntity<ContributionPeriodResponse> getContributionPeriod(
            @PathVariable UUID groupId, @PathVariable UUID periodId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(contributionPeriodService.get(groupId, periodId, currentUser.getId()));
    }

    @PostMapping("/{groupId}/contribution-periods/{periodId}/close")
    public ResponseEntity<ContributionPeriodResponse> closeContributionPeriod(
            @PathVariable UUID groupId, @PathVariable UUID periodId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(contributionPeriodService.close(groupId, periodId, currentUser.getId()));
    }

    @Idempotent(resourceType = "group-fund-contribution")
    @PostMapping("/{groupId}/fund/contribution-requests")
    public ResponseEntity<GroupFundContributionResponse> submitExternalContribution(
            @PathVariable UUID groupId, @Valid @RequestBody ContributeGroupFundRequest request,
            @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                groupFundService.submitExternalContribution(groupId, request, currentUser.getId(), idempotencyKey));
    }

    @PostMapping("/{groupId}/contribution-periods/{periodId}/remind")
    public ResponseEntity<Void> remindContributionPeriod(
            @PathVariable UUID groupId, @PathVariable UUID periodId, @AuthenticationPrincipal User currentUser) {
        contributionPeriodService.remind(groupId, periodId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{groupId}/contribution-periods/{periodId}/obligations/{memberId}")
    public ResponseEntity<ContributionPeriodResponse> adjustContributionObligation(
            @PathVariable UUID groupId, @PathVariable UUID periodId, @PathVariable UUID memberId,
            @Valid @RequestBody AdjustContributionObligationRequest request, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(contributionPeriodService.adjust(groupId, periodId, memberId, request, currentUser.getId()));
    }

    @PostMapping("/{groupId}/fund/contributions/{contributionId}/confirm")
    public ResponseEntity<GroupFundContributionResponse> confirmContribution(
            @PathVariable UUID groupId, @PathVariable UUID contributionId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(groupFundService.confirmContribution(groupId, contributionId, currentUser.getId()));
    }

    @PostMapping("/{groupId}/fund/contributions/{contributionId}/reject")
    public ResponseEntity<GroupFundContributionResponse> rejectContribution(
            @PathVariable UUID groupId, @PathVariable UUID contributionId,
            @Valid @RequestBody ReviewContributionRequest request, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(groupFundService.rejectContribution(
                groupId, contributionId, request.getReason(), currentUser.getId()));
    }

    @GetMapping("/{groupId}/fund/reimbursements")
    public ResponseEntity<Page<FundReimbursementResponse>> listFundReimbursements(
            @PathVariable UUID groupId, Pageable pageable, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(fundReimbursementService.list(groupId, pageable, currentUser.getId()));
    }

    @Idempotent(resourceType = "fund-reimbursement-payment")
    @PostMapping("/{groupId}/fund/reimbursements/{reimbursementId}/payments")
    public ResponseEntity<FundReimbursementResponse> reimburseFromFund(
            @PathVariable UUID groupId, @PathVariable UUID reimbursementId,
            @Valid @RequestBody ReimburseFundRequest request, @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.ok(fundReimbursementService.reimburse(
                groupId, reimbursementId, request, idempotencyKey, currentUser.getId()));
    }

    @GetMapping("/{groupId}/fund/reimbursements/{reimbursementId}/payments")
    public ResponseEntity<java.util.List<FundReimbursementResponse.Payment>> reimbursementHistory(
            @PathVariable UUID groupId, @PathVariable UUID reimbursementId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(fundReimbursementService.history(groupId, reimbursementId, currentUser.getId()));
    }

    public record ReimbursementWalletConsent(UUID accountId) {}

    @PutMapping("/{groupId}/fund/reimbursements/{reimbursementId}/wallet-consent")
    public ResponseEntity<FundReimbursementResponse> authorizeReimbursementWallet(
            @PathVariable UUID groupId, @PathVariable UUID reimbursementId,
            @RequestBody ReimbursementWalletConsent request, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(fundReimbursementService.authorizeWallet(
                groupId, reimbursementId, request.accountId(), currentUser.getId()));
    }

    @GetMapping("/{groupId}")
    public ResponseEntity<GroupDetailResponse> getGroupDetail(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        GroupDetailResponse response = groupService.getGroupDetail(groupId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}")
    public ResponseEntity<GroupResponse> updateGroup(
            @PathVariable UUID groupId,
            @Valid @RequestBody UpdateGroupRequest request,
            @AuthenticationPrincipal User currentUser) {
        GroupResponse response = groupService.updateGroup(groupId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}")
    public ResponseEntity<Void> deleteGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        groupService.deleteGroup(groupId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{groupId}/notifications")
    public ResponseEntity<Map<String, Object>> toggleGroupNotification(
            @PathVariable UUID groupId,
            @RequestParam boolean enabled,
            @AuthenticationPrincipal User currentUser) {
        groupService.toggleGroupNotification(groupId, currentUser.getId(), enabled);
        return ResponseEntity.ok(Map.of(
                "success", true,
                "message", enabled ? "Đã bật thông báo nhóm" : "Đã tắt thông báo nhóm",
                "notificationEnabled", enabled
        ));
    }

    @PostMapping("/{groupId}/leave")
    public ResponseEntity<Void> leaveGroup(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        groupService.leaveGroup(groupId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{groupId}/members")
    public ResponseEntity<com.finance.finance.modules.group.dto.response.GroupInvitationResponse> addMember(
            @PathVariable UUID groupId,
            @Valid @RequestBody AddMemberRequest request,
            @AuthenticationPrincipal User currentUser) {
        com.finance.finance.modules.group.dto.response.GroupInvitationResponse response = groupService.inviteMember(groupId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/invitations/pending")
    public ResponseEntity<List<com.finance.finance.modules.group.dto.response.GroupInvitationResponse>> getPendingInvitations(
            @AuthenticationPrincipal User currentUser) {
        List<com.finance.finance.modules.group.dto.response.GroupInvitationResponse> response = groupService.getPendingInvitations(currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/invitations/{invitationId}/accept")
    public ResponseEntity<MemberResponse> acceptInvitation(
            @PathVariable UUID invitationId,
            @AuthenticationPrincipal User currentUser) {
        MemberResponse response = groupService.acceptInvitation(invitationId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/invitations/{invitationId}/reject")
    public ResponseEntity<Void> rejectInvitation(
            @PathVariable UUID invitationId,
            @AuthenticationPrincipal User currentUser) {
        groupService.rejectInvitation(invitationId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{groupId}/members")
    public ResponseEntity<List<MemberResponse>> getMembers(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        List<MemberResponse> response = groupService.getMembers(groupId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/{groupId}/members/{userId}")
    public ResponseEntity<MemberResponse> getMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @AuthenticationPrincipal User currentUser) {
        MemberResponse response = groupService.getMember(groupId, userId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/members/{userId}")
    public ResponseEntity<MemberResponse> updateMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @Valid @RequestBody UpdateMemberRequest request,
            @AuthenticationPrincipal User currentUser) {
        MemberResponse response = groupService.updateMember(groupId, userId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/members/{userId}")
    public ResponseEntity<Void> removeMember(
            @PathVariable UUID groupId,
            @PathVariable UUID userId,
            @AuthenticationPrincipal User currentUser) {
        groupService.removeMember(groupId, userId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{groupId}/invitations/pending")
    public ResponseEntity<List<GroupInvitationResponse>> getSentPendingInvitations(
            @PathVariable UUID groupId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(groupService.getSentPendingInvitations(groupId, currentUser.getId()));
    }

    @DeleteMapping("/{groupId}/invitations/{invitationId}")
    public ResponseEntity<Void> cancelInvitation(@PathVariable UUID groupId, @PathVariable UUID invitationId,
            @AuthenticationPrincipal User currentUser) {
        groupService.cancelInvitation(groupId, invitationId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    // ============================================================
    // 2. EXPENSES & BALANCES (6 endpoints)
    // ============================================================

    @Idempotent(resourceType = "group_expense")
    @PostMapping("/{groupId}/expenses")
    public ResponseEntity<ExpenseResponse> createExpense(
            @PathVariable UUID groupId,
            @Valid @RequestBody CreateExpenseRequest request,
            @AuthenticationPrincipal User currentUser,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        ExpenseResponse response = expenseService.createExpense(groupId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{groupId}/expenses")
    public ResponseEntity<Page<ExpenseResponse>> getExpenses(
            @PathVariable UUID groupId,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<ExpenseResponse> response = expenseService.getExpenses(groupId, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/{groupId}/expenses/{expenseId}")
    public ResponseEntity<ExpenseResponse> getExpense(
            @PathVariable UUID groupId,
            @PathVariable UUID expenseId,
            @AuthenticationPrincipal User currentUser) {
        ExpenseResponse response = expenseService.getExpense(groupId, expenseId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/expenses/{expenseId}")
    public ResponseEntity<ExpenseResponse> updateExpense(
            @PathVariable UUID groupId,
            @PathVariable UUID expenseId,
            @Valid @RequestBody UpdateExpenseRequest request,
            @AuthenticationPrincipal User currentUser) {
        ExpenseResponse response = expenseService.updateExpense(groupId, expenseId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/expenses/{expenseId}")
    public ResponseEntity<Void> deleteExpense(
            @PathVariable UUID groupId,
            @PathVariable UUID expenseId,
            @AuthenticationPrincipal User currentUser) {
        expenseService.deleteExpense(groupId, expenseId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{groupId}/balances")
    public ResponseEntity<BalanceResponse> getBalances(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        BalanceResponse response = expenseService.getBalances(groupId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    // ============================================================
    // 3. SETTLEMENTS (4 endpoints)
    // ============================================================

    @Idempotent(resourceType = "group-settlement")
    @PostMapping("/{groupId}/settlements")
    public ResponseEntity<SettlementResponse> createSettlement(
            @PathVariable UUID groupId,
            @Valid @RequestBody CreateSettlementRequest request,
            @AuthenticationPrincipal User currentUser) {
        SettlementResponse response = settlementService.createSettlement(groupId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{groupId}/settlements")
    public ResponseEntity<Page<SettlementResponse>> getSettlements(
            @PathVariable UUID groupId,
            @RequestParam(required = false) String status,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<SettlementResponse> response = settlementService.getSettlements(groupId, status, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/settlements/{settlementId}/confirm")
    public ResponseEntity<SettlementResponse> confirmSettlement(
            @PathVariable UUID groupId,
            @PathVariable UUID settlementId,
            @Valid @RequestBody ConfirmSettlementRequest request,
            @AuthenticationPrincipal User currentUser) {
        SettlementResponse response = settlementService.confirmSettlement(groupId, settlementId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/settlements/{settlementId}/reject")
    public ResponseEntity<SettlementResponse> rejectSettlement(
            @PathVariable UUID groupId,
            @PathVariable UUID settlementId,
            @Valid @RequestBody RejectSettlementRequest request,
            @AuthenticationPrincipal User currentUser) {
        SettlementResponse response = settlementService.rejectSettlement(groupId, settlementId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/settlements/{settlementId}/cancel")
    public ResponseEntity<SettlementResponse> cancelSettlement(
            @PathVariable UUID groupId, @PathVariable UUID settlementId, @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.ok(settlementService.cancelSettlement(groupId, settlementId, currentUser.getId()));
    }

    // ============================================================
    // 4. COMMENTS (5 endpoints)
    // ============================================================

    @PostMapping("/{groupId}/comments")
    public ResponseEntity<CommentResponse> createComment(
            @PathVariable UUID groupId,
            @Valid @RequestBody CreateCommentRequest request,
            @AuthenticationPrincipal User currentUser) {
        CommentResponse response = commentService.createComment(groupId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{groupId}/comments")
    public ResponseEntity<Page<CommentResponse>> getComments(
            @PathVariable UUID groupId,
            @RequestParam CommentableType commentableType,
            @RequestParam UUID commentableId,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<CommentResponse> response = commentService.getComments(
                groupId, commentableType, commentableId, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/comments/{commentId}")
    public ResponseEntity<CommentResponse> updateComment(
            @PathVariable UUID groupId,
            @PathVariable UUID commentId,
            @Valid @RequestBody UpdateCommentRequest request,
            @AuthenticationPrincipal User currentUser) {
        CommentResponse response = commentService.updateComment(groupId, commentId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/comments/{commentId}")
    public ResponseEntity<Void> deleteComment(
            @PathVariable UUID groupId,
            @PathVariable UUID commentId,
            @AuthenticationPrincipal User currentUser) {
        commentService.deleteComment(groupId, commentId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    // ============================================================
    // 5. GROUP MESSAGES / CHAT (7 endpoints)
    // ============================================================

    @PostMapping("/{groupId}/messages")
    public ResponseEntity<MessageResponse> sendMessage(
            @PathVariable UUID groupId,
            @Valid @RequestBody SendMessageRequest request,
            @RequestHeader(name = "Idempotency-Key", required = false) String idempotencyKey,
            @AuthenticationPrincipal User currentUser) {
        MessageResponse response = messageService.sendMessage(groupId, request, currentUser.getId(), idempotencyKey);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @PostMapping(value = "/{groupId}/messages/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<MessageResponse.AttachmentSummary> uploadMessageAttachment(
            @PathVariable UUID groupId,
            @RequestParam("file") MultipartFile file,
            @AuthenticationPrincipal User currentUser) {
        try {
            MessageResponse.AttachmentSummary summary = messageService.uploadAttachment(groupId, file, currentUser.getId());
            return ResponseEntity.status(HttpStatus.CREATED).body(summary);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().build();
        } catch (java.io.IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();
        }
    }

    @GetMapping("/{groupId}/messages/attachments/{attachmentId}")
    @PreAuthorize("permitAll()")
    public ResponseEntity<Resource> downloadMessageAttachment(
            @PathVariable UUID groupId,
            @PathVariable UUID attachmentId,
            @RequestParam long expires,
            @RequestParam String signature,
            @RequestParam(name = "viewer", required = false) UUID viewer,
            @RequestParam(defaultValue = "false") boolean thumbnail,
            @AuthenticationPrincipal User currentUser) {
        GroupMessageService.AttachmentDownload download =
                messageService.getAttachmentResource(groupId, attachmentId, viewer,
                        currentUser == null ? null : currentUser.getId(), expires, signature, thumbnail);
        String downloadName = download.fileName() == null ? "finora_attachment" : download.fileName();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(download.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        org.springframework.http.ContentDisposition.inline()
                                .filename(downloadName, java.nio.charset.StandardCharsets.UTF_8)
                                .build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .header(HttpHeaders.PRAGMA, "no-cache")
                .header("Referrer-Policy", "no-referrer")
                .body(download.resource());
    }

    @GetMapping("/{groupId}/messages")
    public ResponseEntity<Page<MessageResponse>> getMessages(
            @PathVariable UUID groupId,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<MessageResponse> response = messageService.getMessages(groupId, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/chat-summary")
    public java.util.List<GroupMessageService.ChatSummary> getChatSummary(@AuthenticationPrincipal User currentUser) {
        return messageService.getChatSummary(currentUser.getId());
    }

    @GetMapping("/{groupId}/messages/history")
    public com.finance.finance.common.pagination.HistoryCursor.Page<MessageResponse> getMessageHistory(
            @PathVariable UUID groupId,
            @RequestParam(defaultValue = "50") int size,
            @RequestParam(required = false) String cursor,
            @AuthenticationPrincipal User currentUser) {
        return messageService.getMessageHistory(groupId, currentUser.getId(), size, cursor);
    }

    @GetMapping("/{groupId}/messages/{messageId}")
    public ResponseEntity<MessageResponse> getMessage(
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @AuthenticationPrincipal User currentUser) {
        MessageResponse response = messageService.getMessage(groupId, messageId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/messages/{messageId}")
    public ResponseEntity<MessageResponse> updateMessage(
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @Valid @RequestBody UpdateMessageRequest request,
            @AuthenticationPrincipal User currentUser) {
        MessageResponse response = messageService.updateMessage(groupId, messageId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/messages/{messageId}/recall")
    public ResponseEntity<MessageResponse> recallMessage(
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @AuthenticationPrincipal User currentUser) {
        MessageResponse response = messageService.recallMessage(groupId, messageId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/messages/{messageId}/react")
    public ResponseEntity<MessageResponse> reactToMessage(
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @RequestParam String reaction,
            @AuthenticationPrincipal User currentUser) {
        MessageResponse response = messageService.reactToMessage(groupId, messageId, reaction, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/messages/{messageId}")
    public ResponseEntity<Void> deleteMessage(
            @PathVariable UUID groupId,
            @PathVariable UUID messageId,
            @AuthenticationPrincipal User currentUser) {
        messageService.deleteMessage(groupId, messageId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{groupId}/messages/mark-read")
    public ResponseEntity<Void> markMessagesAsRead(
            @PathVariable UUID groupId,
            @Valid @RequestBody MarkMessagesReadRequest request,
            @AuthenticationPrincipal User currentUser) {
        messageService.markAsRead(groupId, request, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{groupId}/messages/typing")
    public ResponseEntity<Void> reportTyping(
            @PathVariable UUID groupId,
            @RequestParam(defaultValue = "true") boolean typing,
            @AuthenticationPrincipal User currentUser) {
        messageService.setTyping(groupId, currentUser.getId(), typing);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/{groupId}/messages/typing")
    public ResponseEntity<Map<String, Object>> getTypingUsers(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        List<UUID> typingUserIds = messageService.getTypingUsers(groupId, currentUser.getId());
        return ResponseEntity.ok(Map.of("typingUserIds", typingUserIds));
    }

    @GetMapping("/{groupId}/messages/unread-count")
    public ResponseEntity<Map<String, Long>> getUnreadCount(
            @PathVariable UUID groupId,
            @AuthenticationPrincipal User currentUser) {
        long count = messageService.getUnreadCount(groupId, currentUser.getId());
        return ResponseEntity.ok(Map.of("unreadCount", count));
    }

    // ============================================================
    // 6. CHILD WALLETS (7 endpoints)
    // ============================================================

    @PostMapping(value = "/{groupId}/child-wallets/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, String>> uploadChildWalletAvatar(
            @PathVariable UUID groupId,
            @RequestParam("file") MultipartFile file,
            @AuthenticationPrincipal User currentUser) {
        String avatarUrl = childWalletService.uploadChildWalletAvatar(groupId, file, currentUser.getId());
        return ResponseEntity.ok(Map.of("avatarUrl", avatarUrl, "fileKey", avatarUrl));
    }

    @PostMapping("/{groupId}/child-wallets")
    public ResponseEntity<ChildWalletResponse> createChildWallet(
            @PathVariable UUID groupId,
            @Valid @RequestBody CreateChildWalletRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChildWalletResponse response = childWalletService.createWallet(groupId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{groupId}/child-wallets")
    public ResponseEntity<Page<ChildWalletResponse>> getChildWallets(
            @PathVariable UUID groupId,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<ChildWalletResponse> response = childWalletService.getWallets(groupId, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @GetMapping("/{groupId}/child-wallets/{walletId}")
    public ResponseEntity<ChildWalletResponse> getChildWallet(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @AuthenticationPrincipal User currentUser) {
        ChildWalletResponse response = childWalletService.getWallet(groupId, walletId, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/child-wallets/{walletId}")
    public ResponseEntity<ChildWalletResponse> updateChildWallet(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @Valid @RequestBody UpdateChildWalletRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChildWalletResponse response = childWalletService.updateWallet(groupId, walletId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/child-wallets/{walletId}")
    public ResponseEntity<Void> deleteChildWallet(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @AuthenticationPrincipal User currentUser) {
        childWalletService.deleteWallet(groupId, walletId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/deposit")
    public ResponseEntity<ChildWalletResponse> depositToWallet(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @Valid @RequestBody DepositWalletRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChildWalletResponse response = childWalletService.deposit(groupId, walletId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{groupId}/child-wallets/{walletId}/reset-password")
    public ResponseEntity<Void> resetChildPassword(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @Valid @RequestBody ResetChildPasswordRequest request,
            @AuthenticationPrincipal User currentUser) {
        childWalletService.resetChildPassword(groupId, walletId, request.getNewPassword(), currentUser.getId());
        return ResponseEntity.ok().build();
    }

    /**
     * Rút tiền từ ví con (child wallet)
     * POST /api/v1/groups/{groupId}/child-wallets/{walletId}/withdraw
     * Idempotent: Prevent duplicate withdrawal
     */

    // ============================================================
    // 7. SPEND REQUESTS (5 endpoints)
    // ============================================================

    @PostMapping("/{groupId}/child-wallets/{walletId}/spend-requests")
    public ResponseEntity<SpendRequestResponse> createSpendRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @Valid @RequestBody CreateSpendRequestRequest request,
            @AuthenticationPrincipal User currentUser) {
        SpendRequestResponse response = childManagementService.createSpendRequest(
                groupId, walletId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/money-requests")
    public ResponseEntity<SpendRequestResponse> createMoneyRequest(
            @PathVariable UUID groupId, @PathVariable UUID walletId,
            @Valid @RequestBody CreateMoneyRequest request,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                childManagementService.createMoneyRequest(groupId, walletId, request, currentUser.getId()));
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/transactions")
    public ResponseEntity<SpendRequestResponse> createChildTransaction(
            @PathVariable UUID groupId, @PathVariable UUID walletId,
            @Valid @RequestBody CreateSpendRequestRequest request,
            @AuthenticationPrincipal User currentUser) {
        return ResponseEntity.status(HttpStatus.CREATED).body(
                childManagementService.createDirectChildSpend(groupId, walletId, request, currentUser.getId()));
    }

    @GetMapping("/{groupId}/child-wallets/{walletId}/spend-requests")
    public ResponseEntity<Page<SpendRequestResponse>> getSpendRequests(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @RequestParam(required = false) SpendRequestStatus status,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<SpendRequestResponse> response = childManagementService.getSpendRequests(
                groupId, walletId, status, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/spend-requests/{requestId}/approve")
    public ResponseEntity<SpendRequestResponse> approveSpendRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID requestId,
            @Valid @RequestBody ApproveSpendRequestRequest request,
            @AuthenticationPrincipal User currentUser) {
        SpendRequestResponse response = childManagementService.approveSpendRequest(
                groupId, walletId, requestId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/spend-requests/{requestId}/reject")
    public ResponseEntity<SpendRequestResponse> rejectSpendRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID requestId,
            @Valid @RequestBody RejectSpendRequestRequest request,
            @AuthenticationPrincipal User currentUser) {
        SpendRequestResponse response = childManagementService.rejectSpendRequest(
                groupId, walletId, requestId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/child-wallets/{walletId}/spend-requests/{requestId}")
    public ResponseEntity<Void> cancelSpendRequest(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID requestId,
            @AuthenticationPrincipal User currentUser) {
        childManagementService.cancelSpendRequest(groupId, walletId, requestId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{groupId}/child-wallets/{walletId}/transactions/{transactionId}")
    public ResponseEntity<Void> deleteChildTransaction(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID transactionId,
            @AuthenticationPrincipal User currentUser) {
        childManagementService.deleteChildTransaction(groupId, walletId, transactionId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }

    // ============================================================
    // 8. CHORES (6 endpoints)
    // ============================================================

    @PostMapping("/{groupId}/child-wallets/{walletId}/chores")
    public ResponseEntity<ChoreResponse> createChore(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @Valid @RequestBody CreateChoreRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChoreResponse response = childManagementService.createChore(groupId, walletId, request, currentUser.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{groupId}/child-wallets/{walletId}/chores")
    public ResponseEntity<Page<ChoreResponse>> getChores(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @RequestParam(required = false) ChoreStatus status,
            Pageable pageable,
            @AuthenticationPrincipal User currentUser) {
        Page<ChoreResponse> response = childManagementService.getChores(
                groupId, walletId, status, pageable, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/chores/{choreId}/complete")
    public ResponseEntity<ChoreResponse> completeChore(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID choreId,
            @Valid @RequestBody CompleteChoreRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChoreResponse response = childManagementService.completeChore(
                groupId, walletId, choreId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/chores/{choreId}/approve")
    public ResponseEntity<ChoreResponse> approveChore(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID choreId,
            @Valid @RequestBody ApproveChoreRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChoreResponse response = childManagementService.approveChore(
                groupId, walletId, choreId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{groupId}/child-wallets/{walletId}/chores/{choreId}/reject")
    public ResponseEntity<ChoreResponse> rejectChore(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID choreId,
            @Valid @RequestBody RejectChoreRequest request,
            @AuthenticationPrincipal User currentUser) {
        ChoreResponse response = childManagementService.rejectChore(
                groupId, walletId, choreId, request, currentUser.getId());
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{groupId}/child-wallets/{walletId}/chores/{choreId}")
    public ResponseEntity<Void> deleteChore(
            @PathVariable UUID groupId,
            @PathVariable UUID walletId,
            @PathVariable UUID choreId,
            @AuthenticationPrincipal User currentUser) {
        childManagementService.deleteChore(groupId, walletId, choreId, currentUser.getId());
        return ResponseEntity.noContent().build();
    }
}
