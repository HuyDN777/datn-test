package com.finance.finance.modules.goal.service;

import com.finance.finance.common.enums.GoalStatus;
import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.goal.dto.request.*;
import com.finance.finance.modules.goal.dto.response.*;
import com.finance.finance.modules.goal.entity.Goal;
import com.finance.finance.modules.goal.entity.GoalContribution;
import com.finance.finance.modules.goal.exception.GoalNotFoundException;
import com.finance.finance.modules.goal.repository.GoalContributionRepository;
import com.finance.finance.modules.goal.repository.GoalRepository;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.transaction.dto.request.CreateTransactionRequest;
import com.finance.finance.modules.transaction.service.TransactionService;
import com.finance.finance.modules.group.entity.ChildWallet;
import com.finance.finance.modules.group.entity.ChildSpendRequest;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class GoalService {

    private final GoalRepository goalRepository;
    private final GoalContributionRepository contributionRepository;
    private final TransactionService transactionService;
    private final AccountRepository accountRepository;
    private final CategoryRepository categoryRepository;
    private final com.finance.finance.modules.notification.engine.GoalMilestones goalMilestones;

    @Autowired(required = false)
    private SystemAuditService systemAuditService;
    private final ChildWalletRepository childWalletRepository;
    private final ChildSpendRequestRepository childSpendRequestRepository;

    @Transactional
    public GoalResponse createGoal(UUID userId, CreateGoalRequest request) {
        log.info("Creating goal for user: {}, name: {}", userId, request.getName());

        // Validate target date
        if (request.getTargetDate() != null && request.getTargetDate().isBefore(LocalDate.now())) {
            throw new IllegalArgumentException("Ngày mục tiêu phải trong tương lai");
        }

        BigDecimal maxGoalAmount = new BigDecimal("999999999999999.9999");
        BigDecimal targetAmount = request.getTargetAmount() != null ? request.getTargetAmount() : BigDecimal.ZERO;
        BigDecimal initialAmount = request.getCurrentAmount() != null ? request.getCurrentAmount() : BigDecimal.ZERO;

        if (targetAmount.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("Số tiền mục tiêu phải >= 0");
        }
        if (initialAmount.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException("Số tiền hiện tại phải >= 0");
        }
        if (targetAmount.compareTo(maxGoalAmount) > 0 || initialAmount.compareTo(maxGoalAmount) > 0) {
            throw new IllegalArgumentException("Số tiền vượt quá giới hạn cho phép");
        }
        if (targetAmount.compareTo(BigDecimal.ZERO) > 0 && initialAmount.compareTo(targetAmount) > 0) {
            throw new IllegalArgumentException("Số tiền hiện tại không được vượt quá số tiền mục tiêu");
        }

        // Check duplicate name
        if (goalRepository.existsByNameAndUserId(request.getName(), userId, null)) {
            throw new IllegalArgumentException("Mục tiêu '" + request.getName() + "' đã tồn tại");
        }

        Goal goal = Goal.builder()
                .userId(userId)
                .name(request.getName())
                .goalType(request.getGoalType())
                .targetAmount(targetAmount)
                .currentAmount(initialAmount)
                .currencyCode(request.getCurrencyCode())
                .targetDate(request.getTargetDate())
                .priority(request.getPriority() != null ? request.getPriority() : com.finance.finance.common.enums.GoalPriority.MEDIUM)
                .icon(request.getIcon())
                .color(request.getColor())
                .description(request.getDescription())
                .autoSaveEnabled(request.getAutoSaveEnabled())
                .autoSaveAmount(request.getAutoSaveAmount())
                .autoSaveFrequency(request.getAutoSaveFrequency())
                .accountId(request.getAccountId())
                .status(GoalStatus.IN_PROGRESS)
                .build();

        boolean autoSave = Boolean.TRUE.equals(request.getAutoSaveEnabled());
        goal.setAutoSaveEnabled(autoSave);

        // Calculate next contribution date if auto save enabled
        if (autoSave && request.getAutoSaveFrequency() != null) {
            goal.setNextContributionDate(calculateNextContributionDate(request.getAutoSaveFrequency()));
        }

        goal = goalRepository.save(goal);
        log.info("Goal created: {}", goal.getId());

        // Nếu lúc tạo mục tiêu đã có sẵn số tiền tích lũy ban đầu (> 0), tự động ghi nhận 1 bản ghi nạp tiền ban đầu
        if (goal.getCurrentAmount() != null && goal.getCurrentAmount().compareTo(BigDecimal.ZERO) > 0) {
            GoalContribution initialContribution = GoalContribution.builder()
                    .goal(goal)
                    .amount(goal.getCurrentAmount())
                    .note("Số tiền tích lũy ban đầu khi tạo mục tiêu")
                    .sourceAccountId(request.getAccountId())
                    .build();
            contributionRepository.save(initialContribution);
        }

        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GOAL_CREATED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("GOAL")
                    .resourceId(goal.getId())
                    .newValues(Map.of("targetAmount", goal.getTargetAmount(), "currentAmount", goal.getCurrentAmount()))
                    .build());
        }

        return mapToResponse(goal, false);
    }

    @Transactional(readOnly = true)
    public GoalListResponse getGoals(UUID userId, GoalStatus status) {
        log.info("Getting goals for user: {}", userId);

        List<Goal> goals = status != null 
                ? goalRepository.findByUserIdAndStatus(userId, status)
                : goalRepository.findAllByUserId(userId);

        List<GoalListResponse.GoalSummaryItem> items = goals.stream()
                .map(this::mapToSummaryItem)
                .collect(Collectors.toList());

        // Calculate summary
        BigDecimal totalTarget = goalRepository.calculateTotalTarget(userId);
        BigDecimal totalSaved = goalRepository.calculateTotalSaved(userId);
        Long inProgress = goalRepository.countByStatus(userId, GoalStatus.IN_PROGRESS);
        Long completed = goalRepository.countByStatus(userId, GoalStatus.ACHIEVED);

        GoalListResponse.Summary summary = GoalListResponse.Summary.builder()
                .totalGoals(goals.size())
                .inProgress(inProgress.intValue())
                .completed(completed.intValue())
                .totalTarget(totalTarget)
                .totalSaved(totalSaved)
                .build();

        return GoalListResponse.builder()
                .goals(items)
                .summary(summary)
                .build();
    }

    @Transactional(readOnly = true)
    public GoalResponse getGoalById(UUID userId, UUID goalId) {
        log.info("Getting goal: {}", goalId);

        Goal goal = goalRepository.findByIdAndUserId(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        return mapToResponse(goal, true);
    }

    @Transactional
    public GoalResponse updateGoal(UUID userId, UUID goalId, UpdateGoalRequest request) {
        log.info("Updating goal: {}", goalId);

        Goal goal = goalRepository.findOwnedForUpdate(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        // Check version
        if (!goal.getVersion().equals(request.getVersion())) {
            throw new IllegalStateException("Dữ liệu đã bị thay đổi bởi người khác. Vui lòng tải lại.");
        }

        BigDecimal previousTarget = goal.getTargetAmount();

        // Update fields
        if (request.getName() != null) goal.setName(request.getName());
        if (request.getTargetAmount() != null) goal.setTargetAmount(request.getTargetAmount());
        if (request.getTargetDate() != null) goal.setTargetDate(request.getTargetDate());
        if (request.getPriority() != null) goal.setPriority(request.getPriority());
        if (request.getIcon() != null) goal.setIcon(request.getIcon());
        if (request.getColor() != null) goal.setColor(request.getColor());
        if (request.getDescription() != null) goal.setDescription(request.getDescription());
        if (request.getAutoSaveEnabled() != null) goal.setAutoSaveEnabled(request.getAutoSaveEnabled());
        if (request.getAutoSaveAmount() != null) goal.setAutoSaveAmount(request.getAutoSaveAmount());
        if (request.getAutoSaveFrequency() != null) goal.setAutoSaveFrequency(request.getAutoSaveFrequency());
        if (request.getAccountId() != null) goal.setAccountId(request.getAccountId());

        goal = goalRepository.save(goal);
        if (request.getTargetAmount() != null && goal.getStatus() == GoalStatus.IN_PROGRESS) {
            goalMilestones.evaluate(goal, goal.getCurrentAmount(), previousTarget);
        }
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GOAL_CREATED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("GOAL")
                    .resourceId(goal.getId())
                    .newValues(Map.of("targetAmount", goal.getTargetAmount(), "currentAmount", goal.getCurrentAmount()))
                    .build());
        }

        return mapToResponse(goal, false);
    }

    @Transactional
    public void deleteGoal(UUID userId, UUID goalId) {
        log.info("Deleting goal: {}", goalId);

        Goal goal = goalRepository.findOwnedForUpdate(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        // Kiểm tra nếu còn tiền trong mục tiêu
        if (goal.getCurrentAmount() != null && goal.getCurrentAmount().compareTo(BigDecimal.ZERO) > 0) {
            
            // Tìm tài khoản nguồn từ contribution gần nhất
            UUID defaultAccountId = contributionRepository.findByGoalId(goalId)
                    .stream()
                    .findFirst()
                    .map(GoalContribution::getSourceAccountId)
                    .filter(java.util.Objects::nonNull)
                    .orElse(null);
            
            // Nếu không tìm thấy, lấy tài khoản đầu tiên của user (CASH hoặc bất kỳ)
            if (defaultAccountId == null) {
                defaultAccountId = accountRepository.findAllByUserId(userId)
                        .stream()
                        .filter(acc -> acc.getAccountType() == com.finance.finance.common.enums.AccountType.CASH)
                        .findFirst()
                        .or(() -> accountRepository.findAllByUserId(userId).stream().findFirst())
                        .map(Account::getId)
                        .orElseThrow(() -> new IllegalStateException(
                                String.format("Không thể xóa mục tiêu vì còn %.0f đ và không tìm thấy tài khoản để hoàn tiền. " +
                                        "Vui lòng rút hết tiền trước khi xóa.", goal.getCurrentAmount().doubleValue())));
            }

            Account refundAccount = accountRepository.findById(defaultAccountId)
                    .orElseThrow(() -> new IllegalStateException("Không tìm thấy tài khoản để hoàn tiền"));

            // Tạo transaction INCOME để hoàn tiền
            UUID incomeCategoryId = categoryRepository.findByCode("SAVINGS_WITHDRAWAL")
                    .map(Category::getId)
                    .or(() -> categoryRepository.findByCode("INVESTMENT_INCOME").map(Category::getId))
                    .orElseGet(() -> categoryRepository.findByUserIdOrSystemAndKind(userId, com.finance.finance.common.enums.CategoryKind.INCOME)
                            .stream()
                            .findFirst()
                            .map(Category::getId)
                            .orElse(null));

            if (incomeCategoryId != null) {
                CreateTransactionRequest refundTransaction = CreateTransactionRequest.builder()
                        .accountId(refundAccount.getId())
                        .categoryId(incomeCategoryId)
                        .transactionType(TransactionType.INCOME)
                        .amount(goal.getCurrentAmount())
                        .currencyCode(refundAccount.getCurrencyCode())
                        .transactionDate(LocalDate.now())
                        .description("Hoàn tiền từ mục tiêu bị xóa: " + goal.getName())
                        .note(String.format("Tự động hoàn %.0f đ khi xóa mục tiêu", goal.getCurrentAmount().doubleValue()))
                        .build();

                UUID transactionId = transactionService.createTransaction(userId, refundTransaction).getId();

                // Ghi nhận withdrawal với số âm
                GoalContribution refundContribution = GoalContribution.builder()
                        .goal(goal)
                        .amount(goal.getCurrentAmount().negate())
                        .note("Hoàn tiền khi xóa mục tiêu")
                        .sourceAccountId(refundAccount.getId())
                        .transactionId(transactionId)
                        .build();

                contributionRepository.save(refundContribution);

                log.info("Refunded {} from goal {} to account {}", goal.getCurrentAmount(), goalId, refundAccount.getId());
            }

            // Set current amount về 0 trước khi xóa
            goal.setCurrentAmount(BigDecimal.ZERO);
        }

        // Soft delete
        goal.softDelete();
        goalRepository.save(goal);
        
        log.info("Goal {} deleted successfully. Remaining balance was {}", 
                goalId, goal.getCurrentAmount() != null ? goal.getCurrentAmount() : BigDecimal.ZERO);
    }

    @Transactional
    public ContributeResponse contribute(UUID userId, UUID goalId, ContributeRequest request) {
        log.info("Contributing to goal: {}", goalId);

        Goal goal = goalRepository.findOwnedForUpdate(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        if (goal.getStatus() != GoalStatus.IN_PROGRESS) {
            throw new IllegalStateException("Chỉ có thể đóng góp vào mục tiêu đang thực hiện");
        }

        // Create EXPENSE transaction with "Savings/Investment" category
        // This will deduct money from the account and record it in transaction history
        UUID transactionId = null;
        Optional<ChildWallet> childWalletOpt = childWalletRepository.findByUserId(userId);

        if (childWalletOpt.isPresent()) {
            ChildWallet childWallet = childWalletOpt.get();
            if (childWallet.getBalance().compareTo(request.getAmount()) < 0) {
                throw new IllegalArgumentException(String.format("Số dư Ví của em (%,.0f đ) không đủ để nộp %,.0f đ vào mục tiêu",
                        childWallet.getBalance().doubleValue(), request.getAmount().doubleValue()));
            }

            // Trừ số dư ví của bé
            childWallet.setBalance(childWallet.getBalance().subtract(request.getAmount()));
            childWallet.setUpdatedAt(LocalDateTime.now());
            childWalletRepository.save(childWallet);

            // Ghi nhận hoạt động vào lịch sử giao dịch của ví bé
            UUID savingsCategoryId = categoryRepository.findByCode("SAVINGS_INVESTMENT")
                    .map(Category::getId)
                    .orElseGet(() -> categoryRepository.findByUserIdOrSystemAndKind(userId, com.finance.finance.common.enums.CategoryKind.EXPENSE)
                            .stream()
                            .findFirst()
                            .map(Category::getId)
                            .orElse(null));

            String noteText = request.getNote() != null && !request.getNote().isBlank() ? request.getNote().trim() : ("Nộp tiền vào mục tiêu " + goal.getName());
            ChildSpendRequest spendRequest = ChildSpendRequest.builder()
                    .walletId(childWallet.getId())
                    .amount(request.getAmount())
                    .categoryId(savingsCategoryId != null ? savingsCategoryId : UUID.randomUUID())
                    .description("Nộp tiền vào quỹ/mục tiêu: " + goal.getName())
                    .notes(noteText)
                    .status(com.finance.finance.common.enums.SpendRequestStatus.APPROVED)
                    .respondedByUserId(userId)
                    .respondedAt(LocalDateTime.now())
                    .createdAt(LocalDateTime.now())
                    .updatedAt(LocalDateTime.now())
                    .build();
            childSpendRequestRepository.save(spendRequest);
        } else if (request.getSourceAccountId() != null) {
            // Get account to retrieve currency code
            Account account = accountRepository.findByIdAndUserId(request.getSourceAccountId(), userId)
                    .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản"));
            
            // Find savings category dynamically by code, fallback to first available expense category
            UUID savingsCategoryId = categoryRepository.findByCode("SAVINGS_INVESTMENT")
                    .map(Category::getId)
                    .orElseGet(() -> categoryRepository.findByUserIdOrSystemAndKind(userId, com.finance.finance.common.enums.CategoryKind.EXPENSE)
                            .stream()
                            .findFirst()
                            .map(Category::getId)
                            .orElseThrow(() -> new IllegalStateException("Không tìm thấy danh mục chi tiêu hợp lệ")));
            
            CreateTransactionRequest transactionRequest = CreateTransactionRequest.builder()
                    .accountId(request.getSourceAccountId())
                    .categoryId(savingsCategoryId)
                    .transactionType(TransactionType.EXPENSE)
                    .amount(request.getAmount())
                    .currencyCode(account.getCurrencyCode())
                    .transactionDate(LocalDate.now())
                    .description("Đóng góp vào mục tiêu: " + goal.getName())
                    .note(request.getNote())
                    .build();
            
            transactionId = transactionService.createTransaction(userId, transactionRequest).getId();
        }

        GoalContribution contribution = GoalContribution.builder()
                .goal(goal)
                .amount(request.getAmount())
                .note(request.getNote())
                .sourceAccountId(childWalletOpt.isPresent() ? childWalletOpt.get().getId() : request.getSourceAccountId())
                .transactionId(transactionId)
                .build();

        contribution = contributionRepository.save(contribution);
        
        // Update goal current amount
        BigDecimal currentAmount = goal.getCurrentAmount() != null ? goal.getCurrentAmount() : BigDecimal.ZERO;
        goal.setCurrentAmount(currentAmount.add(request.getAmount()));
        
        // Check if goal is achieved
        boolean wasAchieved = goal.getStatus() == GoalStatus.ACHIEVED;
        if (!wasAchieved && goal.getCurrentAmount().compareTo(goal.getTargetAmount()) >= 0) {
            goal.setStatus(GoalStatus.ACHIEVED);
            goal.setCompletedAt(LocalDateTime.now());
        }

        goalRepository.save(goal);
        goalMilestones.evaluate(goal, currentAmount, goal.getTargetAmount());
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GOAL_CONTRIBUTION_ADDED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("GOAL")
                    .resourceId(goalId)
                    .relatedResourceId(contribution.getId())
                    .newValues(Map.of("amount", request.getAmount(), "currentAmount", goal.getCurrentAmount()))
                    .build());
        }

        return ContributeResponse.builder()
                .contributionId(contribution.getId())
                .goalId(goalId)
                .amount(request.getAmount())
                .newCurrentAmount(goal.getCurrentAmount())
                .newPercentage(goal.getPercentageComplete())
                .remaining(goal.getRemaining())
                .contributedAt(contribution.getContributedAt())
                .build();
    }

    /**
     * Rút tiền từ mục tiêu / khoản tiết kiệm về tài khoản
     */
    @Transactional
    public ContributeResponse withdraw(UUID userId, UUID goalId, WithdrawGoalRequest request) {
        log.info("Withdrawing from goal: {}, user: {}", goalId, userId);

        Goal goal = goalRepository.findOwnedForUpdate(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu / khoản tiết kiệm"));

        if (goal.getStatus() == GoalStatus.CANCELLED) {
            throw new IllegalStateException("Không thể rút tiền từ mục tiêu đã hủy");
        }

        BigDecimal withdrawAmount = request.getAmount();
        if (goal.getCurrentAmount() == null || goal.getCurrentAmount().compareTo(withdrawAmount) < 0) {
            throw new IllegalArgumentException(String.format("Số dư hiện tại (%,.0f đ) không đủ để rút %,.0f đ",
                    goal.getCurrentAmount() != null ? goal.getCurrentAmount().doubleValue() : 0.0,
                    withdrawAmount.doubleValue()));
        }

        // Tạo giao dịch INCOME vào tài khoản đích nếu có
        UUID transactionId = null;
        Optional<ChildWallet> childWalletOpt = childWalletRepository.findByUserId(userId);

        if (childWalletOpt.isPresent()) {
            ChildWallet childWallet = childWalletOpt.get();
            // Cộng lại tiền vào ví của bé
            childWallet.setBalance(childWallet.getBalance().add(withdrawAmount));
            childWallet.setUpdatedAt(LocalDateTime.now());
            childWalletRepository.save(childWallet);

            // Ghi nhận lịch sử rút tiền về ví của bé (Thu nhập vào ví bé)
            UUID incomeCategoryId = categoryRepository.findByCode("SAVINGS_WITHDRAWAL")
                    .map(Category::getId)
                    .orElseGet(() -> categoryRepository.findByUserIdOrSystemAndKind(userId, com.finance.finance.common.enums.CategoryKind.INCOME)
                            .stream()
                            .findFirst()
                            .map(Category::getId)
                            .orElse(null));

            String noteText = request.getNote() != null && !request.getNote().isBlank() ? request.getNote().trim() : ("Rút tiền từ quỹ " + goal.getName());
            ChildSpendRequest depositRecord = ChildSpendRequest.builder()
                    .walletId(childWallet.getId())
                    .amount(withdrawAmount)
                    .categoryId(incomeCategoryId != null ? incomeCategoryId : UUID.randomUUID())
                    .description("[INCOME_DEPOSIT] Rút tiền từ quỹ/mục tiêu: " + goal.getName())
                    .notes(noteText)
                    .status(com.finance.finance.common.enums.SpendRequestStatus.APPROVED)
                    .respondedByUserId(userId)
                    .respondedAt(LocalDateTime.now())
                    .createdAt(LocalDateTime.now())
                    .updatedAt(LocalDateTime.now())
                    .build();
            childSpendRequestRepository.save(depositRecord);
        } else if (request.getTargetAccountId() != null) {
            Account account = accountRepository.findByIdAndUserId(request.getTargetAccountId(), userId)
                    .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản nhận tiền"));
            
            UUID incomeCategoryId = categoryRepository.findByCode("SAVINGS_WITHDRAWAL")
                    .map(Category::getId)
                    .or(() -> categoryRepository.findByCode("INVESTMENT_INCOME").map(Category::getId))
                    .or(() -> categoryRepository.findByCode("INVESTMENT_SYS").map(Category::getId))
                    .orElseGet(() -> categoryRepository.findByUserIdOrSystemAndKind(userId, com.finance.finance.common.enums.CategoryKind.INCOME)
                            .stream()
                            .findFirst()
                            .map(Category::getId)
                            .orElseThrow(() -> new IllegalStateException("Không tìm thấy danh mục thu nhập hợp lệ")));
            
            CreateTransactionRequest transactionRequest = CreateTransactionRequest.builder()
                    .accountId(request.getTargetAccountId())
                    .categoryId(incomeCategoryId)
                    .transactionType(TransactionType.INCOME)
                    .amount(withdrawAmount)
                    .currencyCode(account.getCurrencyCode())
                    .transactionDate(LocalDate.now())
                    .description("Rút tiền từ: " + goal.getName())
                    .note(request.getNote())
                    .build();
            
            transactionId = transactionService.createTransaction(userId, transactionRequest).getId();
        }

        // Lưu bản ghi contribution với số âm đại diện cho rút tiền
        GoalContribution contribution = GoalContribution.builder()
                .goal(goal)
                .amount(withdrawAmount.negate())
                .note(request.getNote() != null && !request.getNote().isBlank() ? request.getNote() : "Rút tiền từ quỹ " + goal.getName())
                .sourceAccountId(childWalletOpt.isPresent() ? childWalletOpt.get().getId() : request.getTargetAccountId())
                .transactionId(transactionId)
                .build();

        contribution = contributionRepository.save(contribution);

        // Giảm số dư hiện tại của mục tiêu/tiết kiệm
        goal.setCurrentAmount(goal.getCurrentAmount().subtract(withdrawAmount));

        // Nếu mục tiêu trước đó ACHIEVED nhưng giờ rút xuống dưới targetAmount thì trở lại IN_PROGRESS
        if (goal.getStatus() == GoalStatus.ACHIEVED && goal.getTargetAmount() != null && goal.getTargetAmount().compareTo(BigDecimal.ZERO) > 0) {
            if (goal.getCurrentAmount().compareTo(goal.getTargetAmount()) < 0) {
                goal.setStatus(GoalStatus.IN_PROGRESS);
                goal.setCompletedAt(null);
            }
        }

        goalRepository.save(goal);
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GOAL_CONTRIBUTION_ADDED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("GOAL")
                    .resourceId(goalId)
                    .relatedResourceId(contribution.getId())
                    .newValues(Map.of("amount", request.getAmount(), "currentAmount", goal.getCurrentAmount()))
                    .build());
        }

        return ContributeResponse.builder()
                .contributionId(contribution.getId())
                .goalId(goalId)
                .amount(withdrawAmount.negate())
                .newCurrentAmount(goal.getCurrentAmount())
                .newPercentage(goal.getPercentageComplete())
                .remaining(goal.getRemaining())
                .contributedAt(contribution.getContributedAt())
                .build();
    }

    @Transactional(readOnly = true)
    public GoalProgressResponse getGoalProgress(UUID userId, UUID goalId) {
        log.info("Getting goal progress: {}", goalId);

        Goal goal = goalRepository.findByIdWithContributions(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        // Calculate current status
        Double expectedPercentage = calculateExpectedPercentage(goal);
        Double currentPercentage = goal.getPercentageComplete();
        Boolean onTrack = currentPercentage >= expectedPercentage;

        GoalProgressResponse.CurrentStatus currentStatus = GoalProgressResponse.CurrentStatus.builder()
                .percentageComplete(currentPercentage)
                .onTrack(onTrack)
                .expectedPercentageByNow(expectedPercentage)
                .behindByPercentage(expectedPercentage - currentPercentage)
                .build();

        // Calculate forecast
        LocalDate forecastDate = calculateForecastDate(goal);
        Integer behindDays = goal.getTargetDate() != null ? 
                (int) ChronoUnit.DAYS.between(goal.getTargetDate(), forecastDate) : 0;

        GoalProgressResponse.Forecast forecast = GoalProgressResponse.Forecast.builder()
                .expectedCompletionDate(forecastDate)
                .behindScheduleDays(Math.max(0, behindDays))
                .needToSaveMonthly(goal.getSuggestedMonthlySaving())
                .build();

        // Build history
        List<GoalProgressResponse.HistoryPoint> history = goal.getContributions().stream()
                .map(c -> GoalProgressResponse.HistoryPoint.builder()
                        .date(c.getContributedAt().toLocalDate())
                        .amount(c.getAmount())
                        .percentage(null) // TODO: Calculate percentage at that time
                        .build())
                .collect(Collectors.toList());

        return GoalProgressResponse.builder()
                .goal(GoalProgressResponse.GoalInfo.builder()
                        .id(goal.getId())
                        .name(goal.getName())
                        .build())
                .currentStatus(currentStatus)
                .forecast(forecast)
                .history(history)
                .chartData(new ArrayList<>()) // TODO: Generate chart data
                .build();
    }

    @Transactional
    public GoalResponse completeGoal(UUID userId, UUID goalId, CompleteGoalRequest request) {
        log.info("Completing goal: {}", goalId);

        Goal goal = goalRepository.findOwnedForUpdate(goalId, userId)
                .orElseThrow(() -> new GoalNotFoundException("Không tìm thấy mục tiêu"));

        goal.complete(request.getCompletedNote(), request.getActualAmountUsed());
        goalRepository.save(goal);
        if (systemAuditService != null) {
            systemAuditService.recordSimple(AuditEventType.GOAL_COMPLETED, "GOAL", goalId,
                    Map.of("currentAmount", goal.getCurrentAmount()));
        }

        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.GOAL_CREATED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("GOAL")
                    .resourceId(goal.getId())
                    .newValues(Map.of("targetAmount", goal.getTargetAmount(), "currentAmount", goal.getCurrentAmount()))
                    .build());
        }

        return mapToResponse(goal, false);
    }

    @Transactional(readOnly = true)
    public GoalSummaryResponse getGoalsSummary(UUID userId) {
        log.info("Getting goals summary for user: {}", userId);

        List<Object[]> statusCounts = goalRepository.countByStatusGrouped(userId);
        Map<GoalStatus, Long> statusMap = statusCounts.stream()
                .collect(Collectors.toMap(
                        row -> (GoalStatus) row[0],
                        row -> ((Number) row[1]).longValue()
                ));

        Long totalGoals = statusMap.values().stream().mapToLong(Long::longValue).sum();
        Long inProgress = statusMap.getOrDefault(GoalStatus.IN_PROGRESS, 0L);
        Long completed = statusMap.getOrDefault(GoalStatus.ACHIEVED, 0L);

        BigDecimal totalTarget = goalRepository.calculateTotalTarget(userId);
        BigDecimal totalSaved = goalRepository.calculateTotalSaved(userId);
        Double overallProgress = totalTarget.compareTo(BigDecimal.ZERO) > 0 ?
                totalSaved.divide(totalTarget, 4, RoundingMode.HALF_UP).multiply(BigDecimal.valueOf(100)).doubleValue() : 0.0;

        // Calculate on track vs behind
        List<Goal> activeGoals = goalRepository.findActiveGoals(userId);
        long onTrack = activeGoals.stream()
                .filter(g -> g.getPercentageComplete() >= calculateExpectedPercentage(g))
                .count();
        long behindSchedule = activeGoals.size() - onTrack;

        GoalSummaryResponse.Summary summary = GoalSummaryResponse.Summary.builder()
                .totalGoals(totalGoals.intValue())
                .inProgress(inProgress.intValue())
                .completed(completed.intValue())
                .onTrack((int) onTrack)
                .behindSchedule((int) behindSchedule)
                .totalTargetAmount(totalTarget)
                .totalSaved(totalSaved)
                .overallProgress(overallProgress)
                .build();

        // By type
        List<Object[]> byTypeData = goalRepository.getSummaryByType(userId);
        List<GoalSummaryResponse.ByType> byType = byTypeData.stream()
                .map(row -> GoalSummaryResponse.ByType.builder()
                        .type((com.finance.finance.common.enums.GoalType) row[0])
                        .count(((Number) row[1]).intValue())
                        .totalTarget((BigDecimal) row[2])
                        .totalSaved((BigDecimal) row[3])
                        .build())
                .collect(Collectors.toList());

        return GoalSummaryResponse.builder()
                .summary(summary)
                .byType(byType)
                .build();
    }

    // Helper methods
    private GoalListResponse.GoalSummaryItem mapToSummaryItem(Goal goal) {
        return GoalListResponse.GoalSummaryItem.builder()
                .id(goal.getId())
                .name(goal.getName())
                .goalType(goal.getGoalType())
                .targetAmount(goal.getTargetAmount())
                .currentAmount(goal.getCurrentAmount())
                .percentageComplete(goal.getPercentageComplete())
                .status(goal.getStatus())
                .targetDate(goal.getTargetDate())
                .daysRemaining(goal.getDaysRemaining())
                .icon(goal.getIcon())
                .color(goal.getColor())
                .build();
    }

    private GoalResponse mapToResponse(Goal goal, boolean includeDetails) {
        GoalResponse.GoalResponseBuilder builder = GoalResponse.builder()
                .id(goal.getId())
                .name(goal.getName())
                .goalType(goal.getGoalType())
                .targetAmount(goal.getTargetAmount())
                .currentAmount(goal.getCurrentAmount())
                .remaining(goal.getRemaining())
                .percentageComplete(goal.getPercentageComplete())
                .currencyCode(goal.getCurrencyCode())
                .status(goal.getStatus())
                .priority(goal.getPriority())
                .icon(goal.getIcon())
                .color(goal.getColor())
                .description(goal.getDescription())
                .targetDate(goal.getTargetDate())
                .daysTotal(goal.getDaysTotal())
                .daysElapsed(goal.getDaysElapsed())
                .daysRemaining(goal.getDaysRemaining())
                .suggestedMonthlySaving(goal.getSuggestedMonthlySaving())
                .createdAt(goal.getCreatedAt())
                .updatedAt(goal.getUpdatedAt())
                .version(goal.getVersion());

        // Auto save settings
        if (goal.getAutoSaveEnabled()) {
            builder.autoSave(GoalResponse.AutoSaveSettings.builder()
                    .enabled(goal.getAutoSaveEnabled())
                    .amount(goal.getAutoSaveAmount())
                    .frequency(goal.getAutoSaveFrequency())
                    .nextContributionDate(goal.getNextContributionDate())
                    .build());
        }

        // Progress info
        Double expectedPercentage = calculateExpectedPercentage(goal);
        builder.progress(GoalResponse.ProgressInfo.builder()
                .onTrack(goal.getPercentageComplete() >= expectedPercentage)
                .expectedAmountByNow(goal.getTargetAmount().multiply(BigDecimal.valueOf(expectedPercentage / 100)))
                .aheadBehind(goal.getCurrentAmount().subtract(goal.getTargetAmount().multiply(BigDecimal.valueOf(expectedPercentage / 100))))
                .completionForecastDate(calculateForecastDate(goal))
                .build());

        if (includeDetails) {
            // Contributions sorted by contributedAt DESC
            List<GoalContribution> contributions = contributionRepository.findByGoalId(goal.getId());
            builder.contributions(contributions.stream()
                    .map(this::mapContributionToResponse)
                    .collect(Collectors.toList()));
        }

        // Completion info
        if (goal.getStatus() == GoalStatus.ACHIEVED) {
            builder.completedAt(goal.getCompletedAt())
                    .completedNote(goal.getCompletedNote())
                    .actualAmountUsed(goal.getActualAmountUsed())
                    .leftover(goal.getCurrentAmount().subtract(goal.getActualAmountUsed() != null ? goal.getActualAmountUsed() : BigDecimal.ZERO));
        }

        return builder.build();
    }

    private GoalResponse.ContributionInfo mapContributionToResponse(GoalContribution contribution) {
        String accountName = null;
        if (contribution.getSourceAccountId() != null) {
            accountName = accountRepository.findById(contribution.getSourceAccountId())
                    .map(Account::getName)
                    .or(() -> childWalletRepository.findById(contribution.getSourceAccountId())
                            .map(ChildWallet::getChildName)
                            .map(name -> "Ví của " + name))
                    .orElse(null);
        }
        return GoalResponse.ContributionInfo.builder()
                .id(contribution.getId())
                .amount(contribution.getAmount())
                .note(contribution.getNote())
                .sourceAccountId(contribution.getSourceAccountId())
                .sourceAccountName(accountName)
                .contributedAt(contribution.getContributedAt())
                .build();
    }

    private Double calculateExpectedPercentage(Goal goal) {
        if (goal.getTargetDate() == null || goal.getCreatedAt() == null) return 0.0;
        
        long totalDays = ChronoUnit.DAYS.between(goal.getCreatedAt().toLocalDate(), goal.getTargetDate());
        long elapsedDays = ChronoUnit.DAYS.between(goal.getCreatedAt().toLocalDate(), LocalDate.now());
        
        if (totalDays <= 0) return 100.0;
        return Math.min(100.0, (double) elapsedDays / totalDays * 100);
    }

    private LocalDate calculateForecastDate(Goal goal) {
        if (goal.getCreatedAt() == null || goal.getTargetAmount() == null || goal.getTargetAmount().compareTo(BigDecimal.ZERO) == 0) {
            return goal.getTargetDate() != null ? goal.getTargetDate() : LocalDate.now();
        }
        
        long daysElapsed = ChronoUnit.DAYS.between(goal.getCreatedAt().toLocalDate(), LocalDate.now());
        if (daysElapsed == 0) return goal.getTargetDate();
        
        if (goal.getCurrentAmount().compareTo(BigDecimal.ZERO) == 0) {
            return goal.getTargetDate() != null ? goal.getTargetDate() : LocalDate.now();
        }

        double dailyProgress = goal.getCurrentAmount().doubleValue() / daysElapsed;
        double daysNeeded = goal.getTargetAmount().doubleValue() / dailyProgress;
        
        return goal.getCreatedAt().toLocalDate().plusDays((long) daysNeeded);
    }

    private LocalDate calculateNextContributionDate(com.finance.finance.common.enums.AutoSaveFrequency frequency) {
        LocalDate now = LocalDate.now();
        switch (frequency) {
            case DAILY: return now.plusDays(1);
            case WEEKLY: return now.plusWeeks(1);
            case MONTHLY: return now.plusMonths(1);
            case QUARTERLY: return now.plusMonths(3);
            default: return now.plusMonths(1);
        }
    }
}
