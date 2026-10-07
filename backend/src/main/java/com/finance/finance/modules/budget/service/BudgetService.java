package com.finance.finance.modules.budget.service;

import com.finance.finance.common.enums.AlertLevel;
import com.finance.finance.common.enums.BudgetPeriodType;
import com.finance.finance.common.enums.BudgetStatus;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.budget.dto.request.*;
import com.finance.finance.modules.budget.dto.response.*;
import com.finance.finance.modules.budget.entity.Budget;
import com.finance.finance.modules.budget.entity.BudgetItem;
import com.finance.finance.modules.budget.exception.BudgetNotFoundException;
import com.finance.finance.modules.budget.exception.DuplicateCategoryInBudgetException;
import com.finance.finance.modules.budget.exception.OverlappingBudgetException;
import com.finance.finance.modules.budget.repository.BudgetItemRepository;
import com.finance.finance.modules.budget.repository.BudgetRepository;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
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
public class BudgetService {

    private final BudgetRepository budgetRepository;
    private final BudgetItemRepository budgetItemRepository;
    private final com.finance.finance.modules.notification.engine.BudgetAlerts budgetAlerts;
    private final CategoryRepository categoryRepository;
    private final TransactionRepository transactionRepository;

    @Autowired(required = false)
    private SystemAuditService systemAuditService;

    /**
     * Tạo budget mới
     */
    @Transactional
    public BudgetResponse createBudget(UUID userId, CreateBudgetRequest request) {
        log.info("Creating budget for user: {}, name: {}", userId, request.getName());

        // Validate dates
        if (request.getEndDate().isBefore(request.getStartDate())) {
            throw new IllegalArgumentException("Ngày kết thúc phải sau ngày bắt đầu");
        }

        // Check overlapping budgets (auto-clean empty 0đ shells that have no items)
        List<Budget> overlapping = budgetRepository.findOverlappingBudgets(userId, request.getPeriodType(),
                request.getStartDate(), request.getEndDate(), null);
        for (Budget existing : overlapping) {
            boolean isEmptyShell = (existing.getTotalAmount() == null || existing.getTotalAmount().signum() <= 0)
                    && budgetItemRepository.findAllByBudgetId(existing.getId()).isEmpty();
            if (isEmptyShell) {
                existing.setDeletedAt(LocalDateTime.now());
                budgetRepository.save(existing);
            } else {
                throw new OverlappingBudgetException("Đã tồn tại ngân sách cho khoảng thời gian này");
            }
        }

        // Validate total amount matches sum of items
        if (request.getItems() != null && !request.getItems().isEmpty()) {
            BigDecimal itemsSum = request.getItems().stream()
                    .map(CreateBudgetRequest.BudgetItemRequest::getAmount)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            
            if (itemsSum.compareTo(request.getTotalAmount()) != 0) {
                throw new IllegalArgumentException(
                        "Tổng số tiền của các danh mục phải bằng tổng ngân sách");
            }
        }

        // Create budget
        Budget budget = Budget.builder()
                .userId(userId)
                .name(request.getName())
                .periodType(request.getPeriodType())
                .startDate(request.getStartDate())
                .endDate(request.getEndDate())
                .totalAmount(request.getTotalAmount())
                .currencyCode(request.getCurrencyCode())
                .rolloverEnabled(request.getRolloverEnabled())
                .alertThresholdPercentage(request.getAlertThresholdPercentage())
                .spentAmount(BigDecimal.ZERO)
                .status(BudgetStatus.ON_TRACK)
                .build();

        budget = budgetRepository.save(budget);

        // Create budget items
        if (request.getItems() != null) {
            for (CreateBudgetRequest.BudgetItemRequest itemRequest : request.getItems()) {
                // Validate category exists
                categoryRepository.findByIdAndUserIdOrSystem(itemRequest.getCategoryId(), userId)
                        .orElseThrow(() -> new IllegalArgumentException("Danh mục không tồn tại"));

                BudgetItem item = BudgetItem.builder()
                        .budget(budget)
                        .categoryId(itemRequest.getCategoryId())
                        .amount(itemRequest.getAmount())
                        .alertThresholdPercentage(itemRequest.getAlertThresholdPercentage())
                        .spentAmount(BigDecimal.ZERO)
                        .alertLevel(AlertLevel.OK)
                        .transactionCount(0)
                        .build();
                
                budget.addItem(item);
            }
            budgetRepository.save(budget);
        }

        recalculateBudget(budget);

        log.info("Budget created successfully: {}", budget.getId());
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.BUDGET_CREATED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("BUDGET")
                    .resourceId(budget.getId())
                    .newValues(Map.of("totalAmount", budget.getTotalAmount()))
                    .build());
        }
        budgetAlerts.evaluate(userId);
        return mapToResponse(budget, false);
    }

    /**
     * Kiểm tra xung đột cho FinAI create_budget:
     * - Bỏ qua ngân sách rỗng (0 đ, 0 danh mục)
     * - Nếu đã có ngân sách trong kỳ nhưng chưa có danh mục người dùng muốn tạo -> cho phép gộp thêm vào ngân sách đó
     * - Chỉ báo lỗi nếu danh mục đó đã tồn tại trong ngân sách kỳ này
     */
    @Transactional(readOnly = true)
    public Optional<String> findFinAiBudgetConflictMessage(UUID userId, CreateBudgetRequest request) {
        List<Budget> overlapping = budgetRepository.findOverlappingBudgets(
                userId, request.getPeriodType(), request.getStartDate(), request.getEndDate(), null);
        for (Budget existing : overlapping) {
            List<BudgetItem> existingItems = budgetItemRepository.findAllByBudgetId(existing.getId());
            boolean isEmptyShell = (existing.getTotalAmount() == null || existing.getTotalAmount().signum() <= 0)
                    && existingItems.isEmpty();
            if (isEmptyShell) continue;

            if (request.getItems() != null) {
                for (CreateBudgetRequest.BudgetItemRequest itemReq : request.getItems()) {
                    boolean dup = existingItems.stream()
                            .anyMatch(ei -> ei.getCategoryId().equals(itemReq.getCategoryId()));
                    if (dup) {
                        String catName = categoryRepository.findByIdAndUserIdOrSystem(itemReq.getCategoryId(), userId)
                                .map(Category::getName)
                                .orElse("danh mục này");
                        return Optional.of("Danh mục " + catName + " đã có hạn mức trong " + existing.getName()
                                + " rồi. Bạn có thể yêu cầu mình cập nhật hạn mức mới hoặc kiểm tra trong mục Quản lý Ngân sách!");
                    }
                }
            }
        }
        return Optional.empty();
    }

    /**
     * Tạo ngân sách mới hoặc gộp thêm danh mục vào ngân sách cùng kỳ đã có (dùng cho FinAI).
     */
    @Transactional
    public BudgetResponse createOrMergeBudget(UUID userId, CreateBudgetRequest request) {
        List<Budget> overlapping = budgetRepository.findOverlappingBudgets(
                userId, request.getPeriodType(), request.getStartDate(), request.getEndDate(), null);
        Budget nonEmptyExisting = null;
        for (Budget existing : overlapping) {
            List<BudgetItem> existingItems = budgetItemRepository.findAllByBudgetId(existing.getId());
            boolean isEmptyShell = (existing.getTotalAmount() == null || existing.getTotalAmount().signum() <= 0)
                    && existingItems.isEmpty();
            if (isEmptyShell) {
                existing.setDeletedAt(LocalDateTime.now());
                budgetRepository.save(existing);
            } else if (nonEmptyExisting == null) {
                nonEmptyExisting = existing;
            }
        }

        if (nonEmptyExisting == null) {
            return createBudget(userId, request);
        }

        if (request.getItems() != null) {
            for (CreateBudgetRequest.BudgetItemRequest itemReq : request.getItems()) {
                BudgetItemRequest addReq = BudgetItemRequest.builder()
                        .categoryId(itemReq.getCategoryId())
                        .amount(itemReq.getAmount())
                        .alertThresholdPercentage(itemReq.getAlertThresholdPercentage() != null
                                ? itemReq.getAlertThresholdPercentage() : 80)
                        .build();
                addBudgetItem(userId, nonEmptyExisting.getId(), addReq);
            }
        }
        return getBudgetById(userId, nonEmptyExisting.getId());
    }

    /**
     * Thêm hạn mức danh mục cho tháng đã chọn (Tự động tạo hoặc lấy Budget tháng đó và thêm item)
     */
    @Transactional
    public BudgetResponse.BudgetItemResponse addCategoryBudgetForMonth(
            UUID userId,
            Integer year,
            Integer month,
            BudgetItemRequest request) {
        log.info("Adding category budget for month {}/{} user: {}", month, year, userId);

        LocalDate startDate = LocalDate.of(year, month, 1);
        LocalDate endDate = startDate.plusMonths(1).minusDays(1);

        List<Budget> existingBudgets = budgetRepository.findBudgetForMonth(userId, year, month);
        Budget targetBudget;

        if (!existingBudgets.isEmpty()) {
            targetBudget = existingBudgets.get(0);
        } else {
            // Tự động tạo ngân sách khung cho tháng
            String budgetName = String.format("Ngân sách Tháng %02d/%d", month, year);
            targetBudget = Budget.builder()
                    .userId(userId)
                    .name(budgetName)
                    .periodType(BudgetPeriodType.MONTHLY)
                    .startDate(startDate)
                    .endDate(endDate)
                    .totalAmount(BigDecimal.ZERO)
                    .currencyCode("VND")
                    .rolloverEnabled(false)
                    .alertThresholdPercentage(80)
                    .spentAmount(BigDecimal.ZERO)
                    .status(BudgetStatus.ON_TRACK)
                    .build();
            targetBudget = budgetRepository.save(targetBudget);
        }

        return addBudgetItem(userId, targetBudget.getId(), request);
    }

    /**
     * Lấy danh sách budgets
     */
    @Transactional(readOnly = true)
    public BudgetListResponse getBudgets(UUID userId, BudgetStatus status, 
                                        BudgetPeriodType periodType, Integer year, Integer month) {
        log.info("Getting budgets for user: {}", userId);

        List<Budget> budgets;
        if (year != null) {
            budgets = budgetRepository.findByPeriod(userId, periodType, year, month);
        } else {
            budgets = budgetRepository.findByUserIdWithFilters(userId, status, periodType);
        }

        List<BudgetListResponse.BudgetSummaryItem> summaryItems = budgets.stream()
                .map(this::mapToSummaryItem)
                .collect(Collectors.toList());

        // Calculate summary
        BudgetListResponse.Summary summary = calculateListSummary(budgets);

        return BudgetListResponse.builder()
                .budgets(summaryItems)
                .summary(summary)
                .build();
    }
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }

    /**
     * Lấy chi tiết budget
     */
    @Transactional(readOnly = true)
    public BudgetResponse getBudgetById(UUID userId, UUID budgetId) {
        log.info("Getting budget detail: {}", budgetId);

        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        return mapToResponse(budget, true);
    }

    /**
     * Cập nhật budget
     */
    @Transactional
    public BudgetResponse updateBudget(UUID userId, UUID budgetId, UpdateBudgetRequest request) {
        log.info("Updating budget: {}", budgetId);

        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        // Check version
        if (!budget.getVersion().equals(request.getVersion())) {
            throw new IllegalStateException("Dữ liệu đã bị thay đổi bởi người khác. Vui lòng tải lại.");
        }

        // Update fields
        if (request.getName() != null) {
            budget.setName(request.getName());
        }
        if (request.getTotalAmount() != null) {
            budget.setTotalAmount(request.getTotalAmount());
        }
        if (request.getAlertThresholdPercentage() != null) {
            budget.setAlertThresholdPercentage(request.getAlertThresholdPercentage());
        }
        if (request.getRolloverEnabled() != null) {
            budget.setRolloverEnabled(request.getRolloverEnabled());
        }

        budget = budgetRepository.save(budget);
        recalculateBudget(budget);

        log.info("Budget updated successfully: {}", budgetId);
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.BUDGET_UPDATED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("BUDGET")
                    .resourceId(budgetId)
                    .newValues(Map.of("totalAmount", budget.getTotalAmount()))
                    .build());
        }
        budgetAlerts.evaluate(userId);
        return mapToResponse(budget, false);
    }

    /**
     * Xóa budget
     */
    @Transactional
    public void deleteBudget(UUID userId, UUID budgetId, Integer version) {
        log.info("Deleting budget: {}", budgetId);

        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        if (!budget.getVersion().equals(version)) {
            throw new IllegalStateException("Dữ liệu đã bị thay đổi bởi người khác. Vui lòng tải lại.");
        }

        budget.softDelete();
        budgetRepository.save(budget);
        log.info("Budget deleted successfully: {}", budgetId);
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.BUDGET_DELETED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("BUDGET")
                    .resourceId(budgetId)
                    .build());
        }
    }

    /**
     * Lấy trạng thái chi tiêu hiện tại
     */
    @Transactional(readOnly = true)
    public BudgetStatusResponse getBudgetStatus(UUID userId, UUID budgetId) {
        log.info("Getting budget status: {}", budgetId);

        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        // Calculate projections
        long totalDays = ChronoUnit.DAYS.between(budget.getStartDate(), budget.getEndDate()) + 1;
        long elapsedDays = ChronoUnit.DAYS.between(budget.getStartDate(), LocalDate.now()) + 1;
        long remainingDays = ChronoUnit.DAYS.between(LocalDate.now(), budget.getEndDate());

        BigDecimal dailyBudget = budget.getTotalAmount()
                .divide(BigDecimal.valueOf(totalDays), 2, RoundingMode.HALF_UP);
        BigDecimal dailyBudgetRemaining = remainingDays > 0 ?
                budget.getRemainingAmount().divide(BigDecimal.valueOf(remainingDays), 2, RoundingMode.HALF_UP) :
                BigDecimal.ZERO;

        BigDecimal projectedSpending = budget.getSpentAmount()
                .divide(BigDecimal.valueOf(elapsedDays), 2, RoundingMode.HALF_UP)
                .multiply(BigDecimal.valueOf(totalDays));

        BigDecimal projectedOverspend = projectedSpending.compareTo(budget.getTotalAmount()) > 0 ?
                projectedSpending.subtract(budget.getTotalAmount()) : BigDecimal.ZERO;

        // Get categories at risk
        List<BudgetItem> itemsAtRisk = budgetItemRepository.findItemsAtRisk(budgetId);
        List<BudgetStatusResponse.CategoryAtRisk> categoriesAtRisk = itemsAtRisk.stream()
                .map(item -> BudgetStatusResponse.CategoryAtRisk.builder()
                        .categoryId(item.getCategoryId())
                        .categoryName(getCategoryName(item.getCategoryId()))
                        .percentageUsed(item.getPercentageUsed())
                        .alertLevel(item.getAlertLevel())
                        .build())
                .collect(Collectors.toList());

        // Generate recommendations
        List<String> recommendations = generateRecommendations(budget, dailyBudgetRemaining, 
                projectedOverspend, remainingDays);

        return BudgetStatusResponse.builder()
                .budgetId(budgetId)
                .status(budget.getStatus())
                .alertLevel(calculateAlertLevel(budget))
                .totalAmount(budget.getTotalAmount())
                .spentAmount(budget.getSpentAmount())
                .remaining(budget.getRemainingAmount())
                .percentageUsed(budget.getPercentageUsed())
                .daysRemaining((int) remainingDays)
                .dailyBudgetRemaining(dailyBudgetRemaining)
                .projectedSpending(projectedSpending)
                .projectedOverspend(projectedOverspend)
                .categoriesAtRisk(categoriesAtRisk)
                .recommendations(recommendations)
                .build();
    }

    /**
     * Thêm budget item
     */
    @Transactional
    public BudgetResponse.BudgetItemResponse addBudgetItem(UUID userId, UUID budgetId, 
                                                          BudgetItemRequest request) {
        log.info("Adding budget item to budget: {}", budgetId);

        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        // Check if category already exists in budget
        if (budgetItemRepository.existsByBudgetIdAndCategoryId(budgetId, request.getCategoryId(), null)) {
            throw new DuplicateCategoryInBudgetException("Danh mục đã tồn tại trong ngân sách");
        }

        // Validate category exists
        categoryRepository.findByIdAndUserIdOrSystem(request.getCategoryId(), userId)
                .orElseThrow(() -> new IllegalArgumentException("Danh mục không tồn tại"));

        BudgetItem item = BudgetItem.builder()
                .budget(budget)
                .categoryId(request.getCategoryId())
                .name(request.getName())
                .amount(request.getAmount())
                .alertThresholdPercentage(request.getAlertThresholdPercentage())
                .spentAmount(BigDecimal.ZERO)
                .alertLevel(AlertLevel.OK)
                .transactionCount(0)
                .build();

        item = budgetItemRepository.save(item);

        // Update budget total amount
        budget.setTotalAmount(budget.getTotalAmount().add(request.getAmount()));
        budget.addItem(item);
        recalculateBudgetItem(item, budget);
        item = budgetItemRepository.save(item);

        log.info("Budget item added successfully: {}", item.getId());

        budgetAlerts.evaluate(userId, item.getCategoryId());
        return mapItemToResponse(item);
    }

    /**
     * Cập nhật budget item
     */
    @Transactional
    public BudgetResponse.BudgetItemResponse updateBudgetItem(UUID userId, UUID budgetId, 
                                                             UUID itemId, UpdateBudgetItemRequest request) {
        log.info("Updating budget item: {}", itemId);

        BudgetItem item = budgetItemRepository.findByIdAndBudgetId(itemId, budgetId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy budget item"));

        // Verify budget ownership
        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        // Check version if provided
        if (request.getVersion() != null && !item.getVersion().equals(request.getVersion())) {
            throw new IllegalStateException("Dữ liệu đã bị thay đổi bởi người khác. Vui lòng tải lại.");
        }

        if (request.getName() != null) {
            item.setName(request.getName().trim());
        }

        if (request.getAmount() != null) {
            BigDecimal diff = request.getAmount().subtract(item.getAmount());
            item.setAmount(request.getAmount());
            budget.setTotalAmount(budget.getTotalAmount().add(diff).max(BigDecimal.ZERO));
        }
        if (request.getAlertThresholdPercentage() != null) {
            item.setAlertThresholdPercentage(request.getAlertThresholdPercentage());
        }

        recalculateBudgetItem(item, budget);

        log.info("Budget item updated successfully: {}", itemId);
        budgetAlerts.evaluate(userId, item.getCategoryId());
        return mapItemToResponse(item);
    }

    /**
     * Xóa budget item
     */
    @Transactional
    public void deleteBudgetItem(UUID userId, UUID budgetId, UUID itemId) {
        log.info("Deleting budget item: {}", itemId);

        // Verify budget ownership
        Budget budget = budgetRepository.findByIdAndUserId(budgetId, userId)
                .orElseThrow(() -> new BudgetNotFoundException("Không tìm thấy ngân sách"));

        BudgetItem item = budgetItemRepository.findByIdAndBudgetId(itemId, budgetId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy budget item"));

        budget.setTotalAmount(budget.getTotalAmount().subtract(item.getAmount()).max(BigDecimal.ZERO));
        budget.removeItem(item);
        budgetItemRepository.delete(item);

        recalculateBudget(budget);
        budgetRepository.save(budget);

        log.info("Budget item deleted successfully: {}", itemId);
    }

    /**
     * Lấy tổng quan tất cả budgets
     */
    @Transactional(readOnly = true)
    public BudgetSummaryResponse getBudgetsSummary(UUID userId, String period) {
        log.info("Getting budgets summary for user: {}", userId);

        // Get current period budget
        Budget currentBudget = budgetRepository.findCurrentMonthBudget(userId, LocalDate.now())
                .orElse(null);

        BudgetSummaryResponse.CurrentPeriod currentPeriod = null;
        if (currentBudget != null) {
            long daysRemaining = ChronoUnit.DAYS.between(LocalDate.now(), currentBudget.getEndDate());
            
            currentPeriod = BudgetSummaryResponse.CurrentPeriod.builder()
                    .name(currentBudget.getName())
                    .startDate(currentBudget.getStartDate())
                    .endDate(currentBudget.getEndDate())
                    .totalBudgeted(currentBudget.getTotalAmount())
                    .totalSpent(currentBudget.getSpentAmount())
                    .totalRemaining(currentBudget.getRemainingAmount())
                    .percentageUsed(currentBudget.getPercentageUsed())
                    .status(currentBudget.getStatus())
                    .daysRemaining((int) daysRemaining)
                    .build();
        }

        // Get by category (from current budget)
        List<BudgetSummaryResponse.ByCategory> byCategory = new ArrayList<>();
        if (currentBudget != null) {
            byCategory = currentBudget.getItems().stream()
                    .map(item -> BudgetSummaryResponse.ByCategory.builder()
                            .category(getCategoryName(item.getCategoryId()))
                            .budgeted(item.getAmount())
                            .spent(item.getSpentAmount())
                            .percentage(item.getPercentageUsed())
                            .status(item.getPercentageUsed() > 100 ? BudgetStatus.EXCEEDED : BudgetStatus.ON_TRACK)
                            .build())
                    .collect(Collectors.toList());
        }

        // Calculate performance (last 6 months)

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
