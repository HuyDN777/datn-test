package com.finance.finance.modules.transaction.service;

import com.finance.finance.common.enums.CategoryStatus;
import com.finance.finance.common.enums.TransactionSource;
import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.model.AuditSource;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.transaction.dto.request.*;
import com.finance.finance.modules.transaction.dto.response.*;
import com.finance.finance.modules.transaction.entity.Transaction;
import com.finance.finance.modules.transaction.exception.InsufficientBalanceException;
import com.finance.finance.modules.transaction.exception.TransactionNotFoundException;
import com.finance.finance.modules.transaction.exception.VersionConflictException;
import com.finance.finance.modules.transaction.mapper.TransactionMapper;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.account.exception.AccountNotFoundException;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.common.upload.FileUploadValidator;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class TransactionService {
    
    private final TransactionRepository transactionRepository;
    private final TransactionMapper transactionMapper;

    @Autowired(required = false)
    private SystemAuditService systemAuditService;
    private final AccountRepository accountRepository;
    private final CategoryRepository categoryRepository;
    private final FileUploadValidator fileUploadValidator;
    private final com.finance.finance.common.upload.ImageCompressionHelper imageCompressionHelper;
    private final com.finance.finance.common.upload.MediaThumbnails mediaThumbnails;
    private final com.finance.finance.modules.notification.engine.BudgetAlerts budgetAlerts;
    private final com.finance.finance.modules.notification.engine.GoalMilestones goalMilestones;
    private final ChildWalletRepository childWalletRepository;
    private final com.finance.finance.modules.ocr.repository.ReceiptRepository receiptRepository;
    private final com.finance.finance.modules.goal.repository.GoalContributionRepository goalContributionRepository;
    private final com.finance.finance.modules.goal.repository.GoalRepository goalRepository;
    private final com.finance.finance.modules.debt.repository.DebtPaymentRepository debtPaymentRepository;
    private final com.finance.finance.modules.debt.repository.DebtRepository debtRepository;
    private final com.finance.finance.modules.group.repository.GroupExpenseRepository groupExpenseRepository;
    private final com.finance.finance.modules.group.repository.GroupFundContributionRepository groupFundContributionRepository;
    private final com.finance.finance.modules.group.repository.FundReimbursementPaymentRepository groupReimbursementPayments;
    private final com.finance.finance.modules.group.repository.GroupSettlementRepository groupSettlementRepository;
    private final com.finance.finance.modules.schedule.repository.ScheduleOccurrenceRepository scheduleOccurrenceRepository;
    
    /**
     * Create a new transaction
     */
    @Transactional
    public TransactionResponse createTransaction(UUID userId, CreateTransactionRequest request) {
        if (childWalletRepository.findByUserId(userId).isPresent()) {
            throw new BusinessException("Tài khoản trẻ em chỉ có thể gửi yêu cầu chi tiêu từ ví do phụ huynh quản lý");
        }
        log.info("Creating transaction for user: {}, type: {}", userId, request.getTransactionType());
        
        // Validate request based on transaction type
        validateTransactionRequest(request);
        String receiptPath = resolveReceiptPath(userId, request);
        
        // Validate primary account
        Account account = accountRepository.findByIdAndUserId(request.getAccountId(), userId)
                .orElseThrow(() -> new AccountNotFoundException("Không tìm thấy tài khoản nguồn: " + request.getAccountId()));
        
        Account toAccount = null;
        if (request.getTransactionType() == TransactionType.TRANSFER) {
            toAccount = accountRepository.findByIdAndUserId(request.getToAccountId(), userId)
                    .orElseThrow(() -> new AccountNotFoundException("Không tìm thấy tài khoản đích: " + request.getToAccountId()));
        }

        // Validate category
        Category category = null;
        if (request.getCategoryId() != null) {
            category = categoryRepository.findByIdAndUserIdOrSystem(request.getCategoryId(), userId)
                    .orElseThrow(() -> new BusinessException("Không tìm thấy danh mục: " + request.getCategoryId()));
        }

        BigDecimal balanceBefore = account.getBalance();
        BigDecimal balanceAfter = balanceBefore;

        // Update balances
        if (request.getTransactionType() == TransactionType.EXPENSE) {
            balanceAfter = balanceBefore.subtract(request.getAmount());
            ensureNonNegativeBalance(account, balanceAfter, "thực hiện giao dịch chi tiêu");
            account.setBalance(balanceAfter);
            accountRepository.save(account);
        } else if (request.getTransactionType() == TransactionType.INCOME) {
            balanceAfter = balanceBefore.add(request.getAmount());
            account.setBalance(balanceAfter);
            accountRepository.save(account);
        } else if (request.getTransactionType() == TransactionType.TRANSFER) {
            balanceAfter = balanceBefore.subtract(request.getAmount());
            if (request.getTransferFee() != null && request.getTransferFee().compareTo(BigDecimal.ZERO) > 0) {
                balanceAfter = balanceAfter.subtract(request.getTransferFee());
            }
            ensureNonNegativeBalance(account, balanceAfter, "thực hiện chuyển khoản");
            account.setBalance(balanceAfter);
            accountRepository.save(account);

            BigDecimal toAmount = request.getToAmount() != null ? request.getToAmount() : request.getAmount();
            toAccount.setBalance(toAccount.getBalance().add(toAmount));
            accountRepository.save(toAccount);
        }
        
        // Build transaction entity
        Transaction transaction = buildTransaction(userId, request, receiptPath);
        transaction.setBalanceBefore(balanceBefore);
        transaction.setBalanceAfter(balanceAfter);
        
        // Save transaction
        Transaction saved = transactionRepository.save(transaction);
        
        log.info("Transaction created successfully: {}", saved.getId());

        if (systemAuditService != null) {
            AuditEventType txEvent = request.getTransactionType() == TransactionType.TRANSFER
                    ? AuditEventType.TRANSACTION_TRANSFER_COMPLETED
                    : AuditEventType.TRANSACTION_CREATED;
            AuditSource txSource = request.getReceiptId() != null ? AuditSource.OCR : null;
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(txEvent)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .source(txSource)
                    .resourceType("TRANSACTION")
                    .resourceId(saved.getId())
                    .relatedResourceId(saved.getToAccountId() != null ? saved.getToAccountId() : saved.getAccountId())
                    .newValues(Map.of(
                            "type", saved.getType().name(),
                            "amount", saved.getAmount(),
                            "accountId", saved.getAccountId(),
                            "balanceBefore", balanceBefore,
                            "balanceAfter", balanceAfter
                    ))
                    .build());
        }

        budgetAlerts.evaluate(userId, expenseCategory(saved));
        
        TransactionResponse.CategoryDto catDto = mapToCategoryDto(category);
        return transactionMapper.toResponse(
                saved,
                account.getName(),
                account.getIcon(),
                toAccount != null ? toAccount.getName() : null,
                catDto,
                balanceBefore,
                balanceAfter
        );
    }
    
    /**
     * Get transaction by ID
     */
    @Transactional(readOnly = true)
    public TransactionResponse getTransactionById(UUID userId, UUID transactionId) {
        Transaction transaction = transactionRepository.findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> new TransactionNotFoundException("Transaction not found: " + transactionId));
        
        Account account = transaction.getAccountId() != null ? 
                accountRepository.findById(transaction.getAccountId()).orElse(null) : null;
        Account toAccount = transaction.getToAccountId() != null ? 
                accountRepository.findById(transaction.getToAccountId()).orElse(null) : null;
        Category category = transaction.getCategoryId() != null ? 
                categoryRepository.findById(transaction.getCategoryId()).orElse(null) : null;

        return transactionMapper.toResponse(
                transaction,
                account != null ? account.getName() : null,
                account != null ? account.getIcon() : null,
                toAccount != null ? toAccount.getName() : null,
                mapToCategoryDto(category),
                null,
                null
        );
    }
    
    /**
     * List transactions with filters and pagination
     */
    @Transactional(readOnly = true)
    public TransactionListResponse listTransactions(UUID userId, TransactionFilter filter) {
        log.debug("Listing transactions for user: {}, filter: {}", userId, filter);
        
        // Build pageable
        Pageable pageable = buildPageable(filter);
        
        // Query transactions
        Page<Transaction> page;
        boolean hasSearch = filter.getSearch() != null && !filter.getSearch().isBlank();
        boolean hasOtherFilters = hasFilters(filter);
        
        if (hasSearch || hasOtherFilters) {
            page = transactionRepository.findWithFilters(
                    userId,
                    filter.getFromDate(),
                    filter.getToDate(),
                    filter.getAccountId(),
                    filter.getCategoryId(),
                    filter.getTransactionType(),
                    filter.getMinAmount(),
                    filter.getMaxAmount(),
                    filter.getCategoryStatus(),
                    filter.getIsExcludedFromReport(),
                    hasSearch ? filter.getSearch().trim() : null,
                    pageable
            );
        } else {
            page = transactionRepository.findByUserId(userId, pageable);
        }
        
        // Batch fetch accounts and categories to enrich responses
        Set<UUID> accountIds = page.getContent().stream()
                .flatMap(tx -> java.util.stream.Stream.of(tx.getAccountId(), tx.getToAccountId()))
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, Account> accountMap = accountIds.isEmpty() ? Collections.emptyMap() :
                accountRepository.findAllById(accountIds).stream()
                        .collect(Collectors.toMap(Account::getId, Function.identity()));

        Set<UUID> categoryIds = page.getContent().stream()
                .map(Transaction::getCategoryId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, Category> categoryMap = categoryIds.isEmpty() ? Collections.emptyMap() :
                categoryRepository.findAllById(categoryIds).stream()
                        .collect(Collectors.toMap(Category::getId, Function.identity()));

        // Map to response
        List<TransactionResponse> transactions = page.getContent().stream()
                .map(tx -> {
                    Account acc = tx.getAccountId() != null ? accountMap.get(tx.getAccountId()) : null;
                    Account toAcc = tx.getToAccountId() != null ? accountMap.get(tx.getToAccountId()) : null;
                    Category cat = tx.getCategoryId() != null ? categoryMap.get(tx.getCategoryId()) : null;
                    return transactionMapper.toResponse(
                            tx,
                            acc != null ? acc.getName() : null,
                            acc != null ? acc.getIcon() : null,
                            toAcc != null ? toAcc.getName() : null,
                            mapToCategoryDto(cat),
                            null,
                            null
                    );
                })
                .toList();
        
        // Calculate summary
        TransactionListResponse.SummaryDto summary = calculateSummary(userId, filter);
        
        // Build pagination
        TransactionListResponse.PaginationDto pagination = TransactionListResponse.PaginationDto.builder()
                .page(filter.getPage())
                .pageSize(filter.getPageSize())
                .totalItems(page.getTotalElements())
                .totalPages(page.getTotalPages())
                .hasNext(page.hasNext())
                .hasPrevious(page.hasPrevious())
                .build();
        
        return TransactionListResponse.builder()
                .transactions(transactions)
                .summary(summary)
                .pagination(pagination)
                .build();
    }
    
    /**
     * Update transaction
     */
    @Transactional
    public TransactionResponse updateTransaction(UUID userId, UUID transactionId, UpdateTransactionRequest request) {
        return updateTransaction(userId, transactionId, request, false);
    }

    @Transactional
    public TransactionResponse updateGroupExpenseTransaction(UUID userId, UUID transactionId, UpdateTransactionRequest request) {
        return updateTransaction(userId, transactionId, request, true);
    }

    private TransactionResponse updateTransaction(UUID userId, UUID transactionId, UpdateTransactionRequest request, boolean groupExpense) {
        log.info("Updating transaction: {}, user: {}", transactionId, userId);
        
        // Find transaction
        Transaction transaction = transactionRepository.findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> new TransactionNotFoundException("Transaction not found: " + transactionId));
        if (!groupExpense) requireStandaloneTransaction(transactionId);
        
        // Check version for optimistic locking if provided
        if (request.getVersion() != null && !transaction.getVersion().equals(request.getVersion())) {
            throw new VersionConflictException("Transaction has been modified by another process", 
                    request.getVersion(), transaction.getVersion());
        }

        // Validate every mutable reference before reverting the old balance impact. This is
        // intentionally fail-fast: a foreign or missing account must not leave the ledger
        // pointing at one account while the balance mutation was applied to another one.
        validateUpdateReferences(userId, transaction, request);

        UUID previousExpenseCategory = expenseCategory(transaction);
        // 1. Revert old balance impact before applying updated values
        revertAccountBalancesForTransaction(userId, transaction);
        
        // 2. Update fields
        updateTransactionFields(transaction, request);

        // 3. Apply new balance impact
        applyAccountBalancesForTransaction(userId, transaction);
        
        try {
            // Save with optimistic locking
            Transaction updated = transactionRepository.save(transaction);
            log.info("Transaction updated successfully: {}", updated.getId());
            if (systemAuditService != null) {
                systemAuditService.record(AuditEventRequest.builder()
                        .eventType(AuditEventType.TRANSACTION_UPDATED)
                        .actorId(userId)
                        .subjectUserId(userId)
                        .resourceType("TRANSACTION")
                        .resourceId(updated.getId())
                        .relatedResourceId(updated.getAccountId())
                        .newValues(Map.of(
                                "amount", updated.getAmount(),
                                "accountId", updated.getAccountId(),
                                "occurredDate", String.valueOf(updated.getOccurredDate())
                        ))
                        .build());
            }

            // Sync OCR receipt if linked
            syncLinkedReceiptOnUpdate(userId, updated);
            
            // Sync Goal if this transaction was linked to a goal contribution or withdrawal
            syncLinkedGoalOnUpdate(updated);
            budgetAlerts.evaluate(userId, previousExpenseCategory, expenseCategory(updated));

            // Sync Debt Payment if this transaction was linked to a debt repayment or collection
            syncLinkedDebtOnUpdate(updated);

            // Sync Schedule occurrence if linked
            syncLinkedScheduleOnUpdate(updated);
            
            Account account = updated.getAccountId() != null ? 
                    accountRepository.findByIdAndUserId(updated.getAccountId(), userId).orElse(null) : null;
            Account toAccount = updated.getToAccountId() != null ? 
                    accountRepository.findByIdAndUserId(updated.getToAccountId(), userId).orElse(null) : null;
            Category category = updated.getCategoryId() != null ? 
                    categoryRepository.findByIdAndUserIdOrSystem(updated.getCategoryId(), userId).orElse(null) : null;

            return transactionMapper.toResponse(
                    updated,
                    account != null ? account.getName() : null,
                    account != null ? account.getIcon() : null,
                    toAccount != null ? toAccount.getName() : null,
                    mapToCategoryDto(category),
                    updated.getBalanceBefore(),
                    updated.getBalanceAfter()
            );
        } catch (ObjectOptimisticLockingFailureException e) {
            throw new VersionConflictException("Transaction has been modified by another process", 
                    request.getVersion(), transaction.getVersion() + 1);
        }
    }
    
    /**
     * Delete transaction (soft delete)
     */
    @Transactional
    public void deleteTransaction(UUID userId, UUID transactionId, Long version) {
        deleteTransaction(userId, transactionId, version, false);
    }

    @Transactional
    public void deleteGroupExpenseTransaction(UUID userId, UUID transactionId) {
        deleteTransaction(userId, transactionId, null, true);
    }

    private void deleteTransaction(UUID userId, UUID transactionId, Long version, boolean groupExpense) {
        log.info("Deleting transaction: {}, user: {}", transactionId, userId);
        
        // Find transaction
        Transaction transaction = transactionRepository.findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> new TransactionNotFoundException("Transaction not found: " + transactionId));
        if (!groupExpense) requireStandaloneTransaction(transactionId);
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
        
        // Check version
        if (version != null && !transaction.getVersion().equals(version)) {
            throw new VersionConflictException("Transaction has been modified by another process", 
                    version, transaction.getVersion());
        }
        
        // Soft delete
        transaction.markAsDeleted();
        transactionRepository.save(transaction);
        
        // Revert account balance changes
        revertAccountBalancesForTransaction(userId, transaction);

        // Unlink OCR receipt if linked so it no longer appears as a paid receipt in OCR history
        unlinkReceiptOnDelete(userId, transaction);
        
        // Sync Goal if this transaction was linked to a goal contribution or withdrawal
        syncLinkedGoalOnDelete(transaction);

        // Sync Debt Payment if linked
        syncLinkedDebtOnDelete(transaction);

        // Sync Schedule occurrence on transaction delete
        syncLinkedScheduleOnDelete(transaction);
        budgetAlerts.evaluate(userId, expenseCategory(transaction));
        
        log.info("Transaction deleted and balance reverted successfully: {}", transactionId);
        if (systemAuditService != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(AuditEventType.TRANSACTION_DELETED)
                    .actorId(userId)
                    .subjectUserId(userId)
                    .resourceType("TRANSACTION")
                    .resourceId(transactionId)
                    .relatedResourceId(transaction.getAccountId())
                    .oldValues(Map.of("amount", transaction.getAmount(), "type", transaction.getType().name()))
                    .build());
        }
    }

    private void ensureNonNegativeBalance(Account account, BigDecimal nextBalance, String actionLabel) {
        if (!account.isCreditCard() && nextBalance.compareTo(BigDecimal.ZERO) < 0) {
            throw new BusinessException(
                    "Số dư tài khoản \"" + account.getName() + "\" không đủ để " + actionLabel);
        }
    }

    private void revertAccountBalancesForTransaction(UUID userId, Transaction transaction) {
        if (transaction.getAccountId() == null) return;
        Account account = requireOwnedAccount(transaction.getAccountId(), userId, "source");
        if (transaction.getType() == TransactionType.EXPENSE) {
            account.setBalance(account.getBalance().add(transaction.getAmount()));
            accountRepository.save(account);
        } else if (transaction.getType() == TransactionType.INCOME) {
            BigDecimal nextBalance = account.getBalance().subtract(transaction.getAmount());
            ensureNonNegativeBalance(account, nextBalance, "hoàn tác giao dịch thu nhập");
            account.setBalance(nextBalance);
            accountRepository.save(account);
        } else if (transaction.getType() == TransactionType.TRANSFER) {
            BigDecimal revertAmount = transaction.getAmount();
            if (transaction.getFeeAmount() != null) {
                revertAmount = revertAmount.add(transaction.getFeeAmount());
            }
            account.setBalance(account.getBalance().add(revertAmount));
            accountRepository.save(account);

            Account toAccount = requireOwnedAccount(transaction.getToAccountId(), userId, "destination");
            BigDecimal toAmount = transaction.getToAmount() != null ? transaction.getToAmount() : transaction.getAmount();
            BigDecimal nextDestBalance = toAccount.getBalance().subtract(toAmount);
            ensureNonNegativeBalance(toAccount, nextDestBalance, "hoàn tác giao dịch nhận chuyển khoản");
            toAccount.setBalance(nextDestBalance);
            accountRepository.save(toAccount);
        }
    }

    private void applyAccountBalancesForTransaction(UUID userId, Transaction transaction) {
        if (transaction.getAccountId() == null) return;
        Account account = requireOwnedAccount(transaction.getAccountId(), userId, "source");
        BigDecimal balanceBefore = account.getBalance();
        BigDecimal balanceAfter = balanceBefore;

        if (transaction.getType() == TransactionType.EXPENSE) {
            balanceAfter = balanceBefore.subtract(transaction.getAmount());
            ensureNonNegativeBalance(account, balanceAfter, "cập nhật giao dịch chi tiêu");
            account.setBalance(balanceAfter);
            accountRepository.save(account);
        } else if (transaction.getType() == TransactionType.INCOME) {
            balanceAfter = balanceBefore.add(transaction.getAmount());
            account.setBalance(balanceAfter);
            accountRepository.save(account);
        } else if (transaction.getType() == TransactionType.TRANSFER) {
            BigDecimal deductAmount = transaction.getAmount();
            if (transaction.getFeeAmount() != null) {
                deductAmount = deductAmount.add(transaction.getFeeAmount());
            }
            balanceAfter = balanceBefore.subtract(deductAmount);
            ensureNonNegativeBalance(account, balanceAfter, "cập nhật chuyển khoản");
            account.setBalance(balanceAfter);
            accountRepository.save(account);

            Account toAccount = requireOwnedAccount(transaction.getToAccountId(), userId, "destination");
            BigDecimal toAmount = transaction.getToAmount() != null ? transaction.getToAmount() : transaction.getAmount();
            toAccount.setBalance(toAccount.getBalance().add(toAmount));
            accountRepository.save(toAccount);
        }

        transaction.setBalanceBefore(balanceBefore);
        transaction.setBalanceAfter(balanceAfter);
    }

    private void validateUpdateReferences(UUID userId, Transaction transaction, UpdateTransactionRequest request) {
        UUID sourceAccountId = request.getAccountId() != null ? request.getAccountId() : transaction.getAccountId();
        UUID destinationAccountId = request.getToAccountId() != null ? request.getToAccountId() : transaction.getToAccountId();
        UUID categoryId = request.getCategoryId() != null ? request.getCategoryId() : transaction.getCategoryId();

        requireOwnedAccount(sourceAccountId, userId, "source");

        if (transaction.getType() == TransactionType.TRANSFER) {
            requireOwnedAccount(destinationAccountId, userId, "destination");
            if (sourceAccountId.equals(destinationAccountId)) {
                throw new BusinessException("Cannot transfer to the same account");
            }
            if (request.getCategoryId() != null) {
                throw new BusinessException("Category must be null for TRANSFER");
            }
        } else {
            if (request.getToAccountId() != null) {
                throw new BusinessException("To account must be null for " + transaction.getType());
            }
            if (categoryId == null || categoryRepository.findByIdAndUserIdOrSystem(categoryId, userId).isEmpty()) {
                throw new BusinessException("Category not found: " + categoryId);
            }
        }
    }

    private Account requireOwnedAccount(UUID accountId, UUID userId, String role) {
        if (accountId == null) {
            throw new AccountNotFoundException("Missing " + role + " account");
        }
        return accountRepository.findByIdAndUserId(accountId, userId)
                .orElseThrow(() -> new AccountNotFoundException(
                        "Cannot find owned " + role + " account: " + accountId));
    }

    private void syncLinkedReceiptOnUpdate(UUID userId, Transaction tx) {
        try {
            if (tx.getReceiptId() != null) {
                receiptRepository.findByIdAndUserId(tx.getReceiptId(), userId).ifPresent(r -> {
                    if (tx.getDescriptionRaw() != null && !tx.getDescriptionRaw().isBlank()) {
                        r.setMerchantName(tx.getDescriptionRaw().trim());
                    }
                    if (tx.getAmount() != null) {
                        r.setTotalAmount(tx.getAmount().longValue());
                    }
                    if (tx.getOccurredDate() != null) {
                        r.setTransactionDate(tx.getOccurredDate());
                    }
                    receiptRepository.save(r);
                });
            } else {
                receiptRepository.findByTransactionId(tx.getId()).ifPresent(r -> {
                    if (tx.getDescriptionRaw() != null && !tx.getDescriptionRaw().isBlank()) {
                        r.setMerchantName(tx.getDescriptionRaw().trim());
                    }
                    if (tx.getAmount() != null) {
                        r.setTotalAmount(tx.getAmount().longValue());
                    }
                    if (tx.getOccurredDate() != null) {
                        r.setTransactionDate(tx.getOccurredDate());
                    }
                    receiptRepository.save(r);
                });
            }
        } catch (Exception ignored) {
        }
    }

    private void unlinkReceiptOnDelete(UUID userId, Transaction tx) {
        try {
            if (tx.getReceiptId() != null) {
                receiptRepository.findByIdAndUserId(tx.getReceiptId(), userId).ifPresent(r -> {
                    r.setTransactionId(null);
                    r.setKind("draft");
                    receiptRepository.save(r);
                });
            }
            receiptRepository.findByTransactionId(tx.getId()).ifPresent(r -> {
                r.setTransactionId(null);
                r.setKind("draft");
                receiptRepository.save(r);
            });
        } catch (Exception ignored) {
        }
    }

    private void syncLinkedGoalOnUpdate(Transaction tx) {
        var contribOpt = goalContributionRepository.findByTransactionId(tx.getId());
        if (contribOpt.isEmpty()) {
            // Fallback cho các giao dịch rút/nạp tiền từ mục tiêu được tạo trước khi có cột transaction_id:
            // Tìm kiếm theo description hoặc note chứa tên mục tiêu
            String desc = tx.getDescriptionRaw() != null ? tx.getDescriptionRaw() : "";
            String note = tx.getNote() != null ? tx.getNote() : "";
            var allUserContribs = goalContributionRepository.findByUserId(tx.getUserId());
            for (var c : allUserContribs) {
                if (c.getGoal() != null && (desc.contains(c.getGoal().getName()) || note.contains(c.getGoal().getName()))) {
                    c.setTransactionId(tx.getId());
                    goalContributionRepository.save(c);
                    contribOpt = java.util.Optional.of(c);
                    break;
                }
            }
        }

        contribOpt.ifPresent(contrib -> {
            com.finance.finance.modules.goal.entity.Goal goal = contrib.getGoal();
            if (goal == null) return;

            // Hoàn lại lượng tiền cũ của contribution này khỏi goal
            BigDecimal oldSignedAmount = contrib.getAmount(); // có thể âm nếu là rút tiền
            BigDecimal currentGoalAmount = goal.getCurrentAmount() != null ? goal.getCurrentAmount() : BigDecimal.ZERO;
            BigDecimal baseAmountWithoutThis = currentGoalAmount.subtract(oldSignedAmount);

            // Tính toán lượng tiền mới theo loại giao dịch
            // Nếu giao dịch là INCOME (rút tiền từ mục tiêu về ví) -> contribution amount là số âm (-amount)
            // Nếu giao dịch là EXPENSE (đóng góp vào mục tiêu) -> contribution amount là số dương (+amount)
            BigDecimal newSignedAmount = tx.getType() == TransactionType.INCOME
                    ? tx.getAmount().negate()
                    : tx.getAmount();

            contrib.setAmount(newSignedAmount);
            if (tx.getNote() != null && !tx.getNote().isBlank()) {
                contrib.setNote(tx.getNote());
            } else if (tx.getDescriptionRaw() != null && !tx.getDescriptionRaw().isBlank()) {
                contrib.setNote(tx.getDescriptionRaw());
            }
            if (tx.getAccountId() != null) {
                contrib.setSourceAccountId(tx.getAccountId());
            }
            goalContributionRepository.save(contrib);

            BigDecimal newGoalAmount = baseAmountWithoutThis.add(newSignedAmount);
            if (newGoalAmount.compareTo(BigDecimal.ZERO) < 0) {
                newGoalAmount = BigDecimal.ZERO;
            }
            goal.setCurrentAmount(newGoalAmount);

            // Cập nhật lại status mục tiêu
            if (goal.getTargetAmount() != null && goal.getTargetAmount().compareTo(BigDecimal.ZERO) > 0) {
                if (newGoalAmount.compareTo(goal.getTargetAmount()) >= 0) {
                    goal.setStatus(com.finance.finance.common.enums.GoalStatus.ACHIEVED);
                } else if (goal.getStatus() == com.finance.finance.common.enums.GoalStatus.ACHIEVED) {
                    goal.setStatus(com.finance.finance.common.enums.GoalStatus.IN_PROGRESS);
                    goal.setCompletedAt(null);
                }
            }
            goalRepository.save(goal);
            goalMilestones.evaluate(goal, currentGoalAmount, goal.getTargetAmount());
            log.info("Synced Goal {} currentAmount to {} after Transaction {} update", goal.getId(), newGoalAmount, tx.getId());
        });
    }

    private void syncLinkedGoalOnDelete(Transaction tx) {
        var contribOpt = goalContributionRepository.findByTransactionId(tx.getId());
        if (contribOpt.isEmpty()) {
            String desc = tx.getDescriptionRaw() != null ? tx.getDescriptionRaw() : "";
            String note = tx.getNote() != null ? tx.getNote() : "";
            var allUserContribs = goalContributionRepository.findByUserId(tx.getUserId());
            for (var c : allUserContribs) {
                if (c.getGoal() != null && (desc.contains(c.getGoal().getName()) || note.contains(c.getGoal().getName()))) {
                    contribOpt = java.util.Optional.of(c);
                    break;
                }
            }
        }

        contribOpt.ifPresent(contrib -> {
            com.finance.finance.modules.goal.entity.Goal goal = contrib.getGoal();
            if (goal != null) {
                BigDecimal signedAmount = contrib.getAmount();
                BigDecimal currentGoalAmount = goal.getCurrentAmount() != null ? goal.getCurrentAmount() : BigDecimal.ZERO;
                BigDecimal newGoalAmount = currentGoalAmount.subtract(signedAmount);
                if (newGoalAmount.compareTo(BigDecimal.ZERO) < 0) {
                    newGoalAmount = BigDecimal.ZERO;
                }
                goal.setCurrentAmount(newGoalAmount);

                if (goal.getTargetAmount() != null && goal.getTargetAmount().compareTo(BigDecimal.ZERO) > 0) {
                    if (newGoalAmount.compareTo(goal.getTargetAmount()) >= 0) {
                        goal.setStatus(com.finance.finance.common.enums.GoalStatus.ACHIEVED);
                    } else if (goal.getStatus() == com.finance.finance.common.enums.GoalStatus.ACHIEVED) {
                        goal.setStatus(com.finance.finance.common.enums.GoalStatus.IN_PROGRESS);
                        goal.setCompletedAt(null);
                    }
                }
                goalRepository.save(goal);
                log.info("Reverted Goal {} currentAmount to {} after Transaction {} delete", goal.getId(), newGoalAmount, tx.getId());
            }
            goalContributionRepository.delete(contrib);
        });
    }

    private void syncLinkedDebtOnUpdate(Transaction tx) {
        debtPaymentRepository.findByTransactionId(tx.getId()).ifPresent(payment -> {
            com.finance.finance.modules.debt.entity.Debt debt = payment.getDebt();
            if (debt == null) return;

            BigDecimal oldPaymentAmount = payment.getAmount() != null ? payment.getAmount() : BigDecimal.ZERO;
            BigDecimal oldInterest = payment.getInterestPaid() != null ? payment.getInterestPaid() : BigDecimal.ZERO;

            BigDecimal newAmount = tx.getAmount() != null ? tx.getAmount() : BigDecimal.ZERO;
            // Nếu khoản cũ toàn bộ là gốc hoặc có tỷ lệ, điều chỉnh gốc theo số tiền mới
            BigDecimal newPrincipal = newAmount;
            BigDecimal newInterest = BigDecimal.ZERO;
            if (oldPaymentAmount.compareTo(BigDecimal.ZERO) > 0 && oldInterest.compareTo(BigDecimal.ZERO) > 0) {
                newInterest = oldInterest;
                newPrincipal = newAmount.subtract(newInterest);
                if (newPrincipal.compareTo(BigDecimal.ZERO) < 0) {
                    newPrincipal = BigDecimal.ZERO;
                    newInterest = newAmount;
                }
            }

            payment.setAmount(newAmount);
            payment.setPrincipalPaid(newPrincipal);
            payment.setInterestPaid(newInterest);
            if (tx.getOccurredDate() != null) {
                payment.setPaymentDate(tx.getOccurredDate());
            }
            if (tx.getAccountId() != null) {
                payment.setAccountId(tx.getAccountId());
            }
            if (tx.getNote() != null && !tx.getNote().isBlank()) {
                payment.setNote(tx.getNote());
            }
            debtPaymentRepository.save(payment);

            // Cập nhật lại paidAmount và interestPaid trong debt
            BigDecimal curPaid = debt.getPaidAmount() != null ? debt.getPaidAmount() : BigDecimal.ZERO;
            BigDecimal curInterest = debt.getInterestPaid() != null ? debt.getInterestPaid() : BigDecimal.ZERO;

            BigDecimal updatedPaid = curPaid.subtract(oldPaymentAmount).add(newAmount);
            BigDecimal updatedInterest = curInterest.subtract(oldInterest).add(newInterest);

            debt.setPaidAmount(updatedPaid.compareTo(BigDecimal.ZERO) < 0 ? BigDecimal.ZERO : updatedPaid);
            debt.setInterestPaid(updatedInterest.compareTo(BigDecimal.ZERO) < 0 ? BigDecimal.ZERO : updatedInterest);
            debt.updateStatus();
            debtRepository.save(debt);
            log.info("Synced Debt {} after Transaction {} update", debt.getId(), tx.getId());
        });
    }

    private void syncLinkedDebtOnDelete(Transaction tx) {
        debtPaymentRepository.findByTransactionId(tx.getId()).ifPresent(payment -> {
            com.finance.finance.modules.debt.entity.Debt debt = payment.getDebt();
            if (debt != null) {
                BigDecimal oldPaymentAmount = payment.getAmount() != null ? payment.getAmount() : BigDecimal.ZERO;
                BigDecimal oldInterest = payment.getInterestPaid() != null ? payment.getInterestPaid() : BigDecimal.ZERO;

                BigDecimal curPaid = debt.getPaidAmount() != null ? debt.getPaidAmount() : BigDecimal.ZERO;
                BigDecimal curInterest = debt.getInterestPaid() != null ? debt.getInterestPaid() : BigDecimal.ZERO;

                BigDecimal updatedPaid = curPaid.subtract(oldPaymentAmount);
                BigDecimal updatedInterest = curInterest.subtract(oldInterest);

                debt.setPaidAmount(updatedPaid.compareTo(BigDecimal.ZERO) < 0 ? BigDecimal.ZERO : updatedPaid);
                debt.setInterestPaid(updatedInterest.compareTo(BigDecimal.ZERO) < 0 ? BigDecimal.ZERO : updatedInterest);
                debt.updateStatus();
                debtRepository.save(debt);
                log.info("Reverted Debt {} after Transaction {} delete", debt.getId(), tx.getId());
            }
            debtPaymentRepository.delete(payment);
        });
    }

    private void requireStandaloneTransaction(UUID id) {
        if (groupExpenseRepository.findByPersonalTransactionId(id).isPresent()
                || groupFundContributionRepository.findByPersonalTransactionId(id).isPresent()
                || groupSettlementRepository.findByOutgoingTransactionIdOrIncomingTransactionId(id, id).isPresent()
                || groupReimbursementPayments.existsByPersonalTransactionId(id)) {
            throw new IllegalStateException("Hãy xử lý giao dịch liên kết trong màn hình tài chính nhóm");
        }
    }

    private void syncLinkedScheduleOnUpdate(Transaction tx) {
        scheduleOccurrenceRepository.findByTransactionId(tx.getId()).ifPresent(occ -> {
            if (tx.getOccurredDate() != null) {
                occ.setActualExecutionDate(tx.getOccurredDate());
                scheduleOccurrenceRepository.save(occ);
            }
        });
    }

    private void syncLinkedScheduleOnDelete(Transaction tx) {
        scheduleOccurrenceRepository.findByTransactionId(tx.getId()).ifPresent(occ -> {
            occ.setTransactionId(null);
            occ.setStatus(com.finance.finance.common.enums.OccurrenceStatus.PENDING);
            scheduleOccurrenceRepository.save(occ);
        });
    }
    
    /**
     * Batch create transactions
     */
    @Transactional
    public BatchCreateResponse batchCreateTransactions(UUID userId, BatchCreateRequest request) {
        log.info("Batch creating {} transactions for user: {}", request.getTransactions().size(), userId);
        
        List<BatchCreateResponse.ResultItem> results = new ArrayList<>();
        int successful = 0;
        int failed = 0;
        
        for (int i = 0; i < request.getTransactions().size(); i++) {
            CreateTransactionRequest txRequest = request.getTransactions().get(i);
            
            try {
                TransactionResponse created = createTransaction(userId, txRequest);
                
                results.add(BatchCreateResponse.ResultItem.builder()
                        .index(i)
                        .status("SUCCESS")
                        .transactionId(created.getId())
                        .syncSeq(created.getSyncSeq())
                        .build());
                
                successful++;
            } catch (Exception e) {
                log.warn("Failed to create transaction at index {}: {}", i, e.getMessage());
                
                results.add(BatchCreateResponse.ResultItem.builder()
                        .index(i)
                        .status("FAILED")
                        .errorMessage(e.getMessage())
                        .build());
                
                failed++;
                
                // Stop if skipOnError is false
                if (!request.getSkipOnError()) {
                    break;
                }
            }
        }
        
        log.info("Batch create completed: {} successful, {} failed", successful, failed);
        
        return BatchCreateResponse.builder()

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
