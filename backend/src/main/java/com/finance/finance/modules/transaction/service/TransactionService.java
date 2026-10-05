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
                .total(request.getTransactions().size())
                .successful(successful)
                .failed(failed)
                .results(results)
                .build();
    }
    
    /**
     * Split transaction
     */
    @Transactional
    public List<TransactionResponse> splitTransaction(UUID userId, UUID transactionId, SplitTransactionRequest request) {
        log.info("Splitting transaction: {}, into {} parts", transactionId, request.getSplits().size());
        
        // Find original transaction
        Transaction original = transactionRepository.findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> new TransactionNotFoundException("Transaction not found: " + transactionId));
        
        // Validate split amounts sum equals original amount
        BigDecimal totalSplitAmount = request.getSplits().stream()
                .map(SplitTransactionRequest.SplitItem::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        
        if (original.getAmount().compareTo(totalSplitAmount) != 0) {
            throw new BusinessException("Split amounts sum (" + totalSplitAmount + 
                    ") does not match original amount (" + original.getAmount() + ")");
        }
        
        // Create split transactions
        List<TransactionResponse> splitTransactions = new ArrayList<>();
        
        for (SplitTransactionRequest.SplitItem split : request.getSplits()) {
            Transaction splitTx = Transaction.builder()
                    .userId(userId)
                    .accountId(original.getAccountId())
                    .type(original.getType())
                    .amount(split.getAmount())
                    .currencyCode(original.getCurrencyCode())
                    .exchangeRate(original.getExchangeRate())
                    .baseAmount(split.getAmount().multiply(original.getExchangeRate()))
                    .occurredDate(original.getOccurredDate())
                    .occurredAt(original.getOccurredAt())
                    .descriptionRaw(split.getDescription())
                    .categoryId(split.getCategoryId())
                    .note(split.getNote())
                    .source(TransactionSource.MANUAL)
                    .categoryStatus(CategoryStatus.CONFIRMED)
                    .build();
            
            Transaction saved = transactionRepository.save(splitTx);
            splitTransactions.add(transactionMapper.toResponse(saved));
        }
        
        // Delete original if requested
        if (request.getDeleteOriginal()) {
            original.markAsDeleted();
            transactionRepository.save(original);
        }
        
        if (original.getType() == TransactionType.EXPENSE) {
            List<UUID> categories = new ArrayList<>();
            categories.add(original.getCategoryId());
            request.getSplits().forEach(split -> categories.add(split.getCategoryId()));
            budgetAlerts.evaluate(userId, categories.toArray(UUID[]::new));
        }
        log.info("Transaction split completed: {} parts created", splitTransactions.size());
        
        return splitTransactions;
    }
    
    /**
     * Get transaction summary
     */
    @Transactional(readOnly = true)
    public TransactionSummaryResponse getTransactionSummary(UUID userId, LocalDate fromDate, LocalDate toDate, String groupBy) {
        return getTransactionSummary(userId, fromDate, toDate, groupBy, null);
    }

    @Transactional(readOnly = true)
    public TransactionSummaryResponse getTransactionSummary(UUID userId, LocalDate fromDate, LocalDate toDate, String groupBy, UUID accountId) {
        log.debug("Getting transaction summary for user: {}, from: {}, to: {}, account: {}", userId, fromDate, toDate, accountId);
        
        // Get summary data
        BigDecimal totalIncome = BigDecimal.ZERO;
        BigDecimal totalExpense = BigDecimal.ZERO;
        Long transactionCount = 0L;
        Object raw = transactionRepository.getRecognizedSummary(userId, fromDate, toDate, accountId);
        Object[] summaryData = null;
        if (raw instanceof Object[] arr) {
            if (arr.length > 0 && arr[0] instanceof Object[] nested) {
                summaryData = nested;
            } else {
                summaryData = arr;
            }
        }
        if (summaryData != null && summaryData.length >= 3) {
            totalIncome = toBigDecimal(summaryData[0]);
            totalExpense = toBigDecimal(summaryData[1]);
            if (summaryData[2] instanceof Number num) transactionCount = num.longValue();
        }
        
        // Calculate net cash flow
        BigDecimal netCashFlow = totalIncome.subtract(totalExpense);
        Object[] walletTotals = transactionRepository.getSummary(userId, fromDate, toDate, accountId, null);
        if (walletTotals != null && walletTotals.length > 0 && walletTotals[0] instanceof Object[] nested) walletTotals = nested;
        BigDecimal walletIn = walletTotals != null && walletTotals.length >= 2 ? toBigDecimal(walletTotals[0]) : BigDecimal.ZERO;
        BigDecimal walletOut = walletTotals != null && walletTotals.length >= 2 ? toBigDecimal(walletTotals[1]) : BigDecimal.ZERO;
        
        // Calculate average daily expense
        long days = java.time.temporal.ChronoUnit.DAYS.between(fromDate, toDate) + 1;
        BigDecimal averageDailyExpense = days > 0 ? totalExpense.divide(BigDecimal.valueOf(days), 2, RoundingMode.HALF_UP) : BigDecimal.ZERO;
        
        // Get largest expense
        List<Object[]> largestExpenses = transactionRepository.getLargestRecognizedCost(userId, fromDate, toDate, accountId);
        TransactionSummaryResponse.LargestExpenseDto largestExpense = null;
        if (!largestExpenses.isEmpty()) {
            Object[] largest = largestExpenses.get(0);
            largestExpense = TransactionSummaryResponse.LargestExpenseDto.builder()
                    .amount(toBigDecimal(largest[0]))
                    .description((String) largest[1])
                    .date(LocalDate.parse(largest[2].toString()))
                    .build();
        }
        
        // Get most frequent category
        List<Object[]> categoryData = transactionRepository.getRecognizedCategories(userId, fromDate, toDate, accountId);
        var topCategory = categoryData.stream().max(java.util.Comparator.comparingLong(row -> ((Number) row[2]).longValue()));
        TransactionSummaryResponse.MostFrequentCategoryDto mostFrequentCategory = null;
        // Resolve the top category from the same batch as the category breakdown.
        var categoryIds = categoryData.stream().map(row -> (UUID) row[0]).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, String> categoryNameMap = categoryIds.isEmpty() ? Map.of() :
                categoryRepository.findAllById(categoryIds).stream().collect(Collectors.toMap(Category::getId, Category::getName));
        if (topCategory.isPresent()) {
            Object[] row = topCategory.get();
            UUID catId = (UUID) row[0];
            mostFrequentCategory = TransactionSummaryResponse.MostFrequentCategoryDto.builder()
                    .id(catId)
                    .name(categoryNameMap.getOrDefault(catId, ""))
                    .count(((Number) row[2]).intValue())
                    .totalAmount(toBigDecimal(row[1]))
                    .build();
        }
        
        // Build summary
        TransactionSummaryResponse.SummaryDto summary = TransactionSummaryResponse.SummaryDto.builder()
                .totalIncome(totalIncome)
                .totalExpense(totalExpense)
                .netCashFlow(netCashFlow)
                .walletCashIn(walletIn)
                .walletCashOut(walletOut)
                .walletNetCashFlow(walletIn.subtract(walletOut))
                .averageDailyExpense(averageDailyExpense)
                .transactionCount(transactionCount.intValue())
                .largestExpense(largestExpense)
                .mostFrequentCategory(mostFrequentCategory)
                .build();
        
        // Get by category
        
        // Tính tổng thực tế của các danh mục để tỷ lệ phần trăm cộng lại luôn chuẩn 100%
        BigDecimal sumCategoryAmount = categoryData.stream()
                .map(data -> toBigDecimal(data[1]))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        final BigDecimal effectiveTotalExpense = sumCategoryAmount.compareTo(BigDecimal.ZERO) > 0
                ? sumCategoryAmount
                : (totalExpense != null ? totalExpense : BigDecimal.ZERO);
        
        List<TransactionSummaryResponse.CategoryItemDto> byCategory = categoryData.stream()
                .map(data -> {
                    UUID catId = (UUID) data[0];
                    String catName = catId != null ? categoryNameMap.getOrDefault(catId, "") : "";
                    BigDecimal amount = toBigDecimal(data[1]);
                    BigDecimal percentage = (effectiveTotalExpense.compareTo(BigDecimal.ZERO) > 0)
                            ? amount.divide(effectiveTotalExpense, 4, RoundingMode.HALF_UP).multiply(BigDecimal.valueOf(100))
                            : BigDecimal.ZERO;
                    Number count = data[2] instanceof Number num ? num : 0;
                    BigDecimal avgAmount = toBigDecimal(data[3]);
                    return TransactionSummaryResponse.CategoryItemDto.builder()
                            .categoryId(catId)
                            .categoryName(catName)
                            .totalAmount(amount)
                            .percentage(percentage)
                            .transactionCount(count.intValue())
                            .averageAmount(avgAmount)
                            .build();
                })
                .toList();
        
        // Get by period (flow by day or month)
        List<TransactionSummaryResponse.PeriodItemDto> byPeriod = new ArrayList<>();
        try {
            boolean isDaily = "day".equalsIgnoreCase(groupBy);
            List<Object[]> flowData = transactionRepository.getRecognizedPeriods(userId, fromDate, toDate, accountId,
                    isDaily ? "YYYY-MM-DD" : "YYYY-MM");
            for (Object[] item : flowData) {
                String dateStr = (String) item[0];
                BigDecimal inc = toBigDecimal(item[1]);
                BigDecimal exp = toBigDecimal(item[2]);
                Number count = (Number) item[3];
                byPeriod.add(TransactionSummaryResponse.PeriodItemDto.builder()
                        .date(dateStr)
                        .income(inc)
                        .expense(exp)
                        .net(inc.subtract(exp))
                        .transactionCount(count != null ? count.intValue() : 0)
                        .build());
            }
        } catch (Exception e) {
            log.warn("Failed to get flow for summary (groupBy: {}): {}", groupBy, e.getMessage());
        }
        
        return TransactionSummaryResponse.builder()
                .period(TransactionSummaryResponse.PeriodDto.builder()
                        .from(fromDate)
                        .to(toDate)
                        .groupBy(groupBy)
                        .build())
                .summary(summary)
                .byCategory(byCategory)
                .byPeriod(byPeriod)
                .currencyCode("VND") // TODO: Get from user's base currency
                .build();
    }
    
    // Private helper methods
    
    private void validateTransactionRequest(CreateTransactionRequest request) {
        TransactionType type = request.getTransactionType();
        
        // TRANSFER validation
        if (type == TransactionType.TRANSFER) {
            if (request.getToAccountId() == null) {
                throw new BusinessException("To account is required for TRANSFER");
            }
            if (request.getAccountId().equals(request.getToAccountId())) {
                throw new BusinessException("Cannot transfer to the same account");
            }
            if (request.getCategoryId() != null) {
                throw new BusinessException("Category must be null for TRANSFER");
            }
        }
        
        // INCOME/EXPENSE validation
        if (type == TransactionType.INCOME || type == TransactionType.EXPENSE) {
            if (request.getCategoryId() == null) {
                throw new BusinessException("Category is required for " + type);
            }
            if (request.getToAccountId() != null) {
                throw new BusinessException("To account must be null for " + type);
            }
        }
        
        // Date validation
        if (request.getTransactionDate().isAfter(LocalDate.now())) {
            throw new BusinessException("Transaction date cannot be in the future");
        }
    }
    
    private String resolveReceiptPath(UUID userId, CreateTransactionRequest request) {
        String requestedPath = com.finance.finance.common.upload.AttachmentUrlSigner.stripQuery(request.getReceiptUrl());
        if (request.getReceiptId() != null) {
            var receipt = receiptRepository.findByIdAndUserId(request.getReceiptId(), userId)
                    .orElseThrow(() -> new BusinessException("Receipt is unavailable"));
            if (requestedPath != null && !requestedPath.isBlank() && !Objects.equals(requestedPath, receipt.getImageUrl())) {
                throw new BusinessException("Receipt image does not match the selected receipt");
            }
            return receipt.getImageUrl();
        }
        if (requestedPath == null || requestedPath.isBlank()) {
            return null;
        }
        if (!requestedPath.startsWith("/uploads/receipts/")
                || !receiptRepository.existsByImageUrlAndUserId(requestedPath, userId)) {
            throw new BusinessException("Receipt image is unavailable");
        }
        return requestedPath;
    }

    private Transaction buildTransaction(UUID userId, CreateTransactionRequest request, String receiptPath) {
        LocalTime time = request.getTransactionTime() != null ? 
                request.getTransactionTime() : LocalTime.now();
        
        LocalDateTime dateTime = LocalDateTime.of(request.getTransactionDate(), time);
        Instant occurredAt = dateTime.atZone(ZoneId.systemDefault()).toInstant();
        
        // Calculate base amount (assuming same currency for now)
        BigDecimal exchangeRate = BigDecimal.ONE; // TODO: Get real exchange rate
        BigDecimal baseAmount = request.getAmount().multiply(exchangeRate);
        
        // Build location JSON
        String locationJson = null;
        if (request.getLocation() != null) {
            locationJson = String.format("{\"latitude\":%s,\"longitude\":%s,\"address\":\"%s\"}",
                    request.getLocation().getLatitude(),
                    request.getLocation().getLongitude(),
                    request.getLocation().getAddress());
        }
        
        return Transaction.builder()
                .userId(userId)
                .accountId(request.getAccountId())
                .toAccountId(request.getToAccountId())
                .categoryId(request.getCategoryId())
                .receiptId(request.getReceiptId())
                .receiptUrl(receiptPath)
                .type(request.getTransactionType())
                .amount(request.getAmount())
                .currencyCode(request.getCurrencyCode())
                .exchangeRate(exchangeRate)
                .baseAmount(baseAmount)
                .feeAmount(request.getTransferFee() != null ? request.getTransferFee() : BigDecimal.ZERO)
                .toAmount(request.getToAmount())
                .occurredDate(request.getTransactionDate())
                .occurredAt(occurredAt)
                .descriptionRaw(request.getDescription())
                .note(request.getNote())
                .source(TransactionSource.MANUAL)
                .isExcludedFromReport(request.getIsExcludedFromReport() != null ? request.getIsExcludedFromReport() : false)
                .location(locationJson)
                .categoryStatus(CategoryStatus.CONFIRMED)
                .build();
    }
    
    private void updateTransactionFields(Transaction transaction, UpdateTransactionRequest request) {
        if (request.getAccountId() != null) {
            transaction.setAccountId(request.getAccountId());
        }
        if (request.getToAccountId() != null) {
            transaction.setToAccountId(request.getToAccountId());
        }
        if (request.getAmount() != null) {
            transaction.setAmount(request.getAmount());
            transaction.setBaseAmount(request.getAmount().multiply(transaction.getExchangeRate()));
            if (transaction.getType() == TransactionType.TRANSFER) {
                transaction.setToAmount(request.getAmount());
            }
        }
        if (request.getDescription() != null) {
            transaction.setDescriptionRaw(request.getDescription());
        }
        if (request.getTransactionDate() != null) {
            transaction.setOccurredDate(request.getTransactionDate());
            
            LocalTime time = request.getTransactionTime() != null ? 
                    request.getTransactionTime() : transaction.getOccurredAt().atZone(ZoneId.systemDefault()).toLocalTime();
            
            LocalDateTime dateTime = LocalDateTime.of(request.getTransactionDate(), time);
            transaction.setOccurredAt(dateTime.atZone(ZoneId.systemDefault()).toInstant());
        } else if (request.getTransactionTime() != null && transaction.getOccurredDate() != null) {
            LocalDateTime dateTime = LocalDateTime.of(transaction.getOccurredDate(), request.getTransactionTime());
            transaction.setOccurredAt(dateTime.atZone(ZoneId.systemDefault()).toInstant());
        }
        if (request.getCategoryId() != null) {
            transaction.setCategoryId(request.getCategoryId());
        }
        if (request.getNote() != null) {
            transaction.setNote(request.getNote());
        }
        if (request.getIsExcludedFromReport() != null) {
            transaction.setExcludedFromReport(request.getIsExcludedFromReport());
        }
        if (request.getLocation() != null) {
            String locationJson = String.format("{\"latitude\":%s,\"longitude\":%s,\"address\":\"%s\"}",
                    request.getLocation().getLatitude(),
                    request.getLocation().getLongitude(),
                    request.getLocation().getAddress());
            transaction.setLocation(locationJson);
        }
    }
    
    private Pageable buildPageable(TransactionFilter filter) {
        Sort.Direction direction = filter.getSortOrder().equalsIgnoreCase("desc") ? 
                Sort.Direction.DESC : Sort.Direction.ASC;
        String primarySort = convertSortField(filter.getSortBy());
        
        Sort sort = Sort.by(direction, primarySort);
        if ("occurredDate".equals(primarySort)) {
            sort = sort.and(Sort.by(direction, "occurredAt"))
                       .and(Sort.by(direction, "createdAt"));
        }
        
        return PageRequest.of(filter.getPage() - 1, filter.getLimit(), sort);
    }

    private String convertSortField(String sortBy) {
        if (sortBy == null) return "occurredDate";
        return switch (sortBy) {
            case "transaction_date", "transactionDate", "occurred_date" -> "occurredDate";
            case "amount" -> "amount";
            case "created_at", "createdAt" -> "createdAt";
            default -> "occurredDate";
        };
    }
    
    private boolean hasFilters(TransactionFilter filter) {
        return filter.getFromDate() != null ||
               filter.getToDate() != null ||
               filter.getAccountId() != null ||
               filter.getCategoryId() != null ||
               filter.getTransactionType() != null ||
               filter.getMinAmount() != null ||
               filter.getMaxAmount() != null ||
               filter.getCategoryStatus() != null ||
               filter.getIsExcludedFromReport() != null;
    }
    
    private TransactionListResponse.SummaryDto calculateSummary(UUID userId, TransactionFilter filter) {
        LocalDate fromDate = filter.getFromDate() != null ? filter.getFromDate() : LocalDate.now().withDayOfMonth(1);
        LocalDate toDate = filter.getToDate() != null ? filter.getToDate() : LocalDate.now();
        
        BigDecimal totalIncome = BigDecimal.ZERO;
        BigDecimal totalExpense = BigDecimal.ZERO;
        int transactionCount = 0;

        Object raw = transactionRepository.getSummary(userId, fromDate, toDate, filter.getAccountId(), filter.getIsExcludedFromReport());
        Object[] summaryData = null;
        if (raw instanceof Object[] arr) {
            if (arr.length > 0 && arr[0] instanceof Object[] nested) {
                summaryData = nested;
            } else {
                summaryData = arr;
            }
        }
        if (summaryData != null && summaryData.length >= 3) {
            totalIncome = toBigDecimal(summaryData[0]);
            totalExpense = toBigDecimal(summaryData[1]);
            if (summaryData[2] instanceof Number num) transactionCount = num.intValue();
        }
        
        BigDecimal netCashFlow = totalIncome.subtract(totalExpense);
        
        return TransactionListResponse.SummaryDto.builder()
                .totalIncome(totalIncome)
                .totalExpense(totalExpense)
                .netCashFlow(netCashFlow)
                .transactionCount(transactionCount)
                .build();
    }

    private BigDecimal toBigDecimal(Object obj) {
        if (obj == null) return BigDecimal.ZERO;
        if (obj instanceof BigDecimal bd) return bd;
        if (obj instanceof Number num) return BigDecimal.valueOf(num.doubleValue());
        try {
            return new BigDecimal(obj.toString());
        } catch (Exception e) {
            return BigDecimal.ZERO;
        }
    }

    private TransactionResponse.CategoryDto mapToCategoryDto(Category category) {
        if (category == null) {
            return null;
        }
        return TransactionResponse.CategoryDto.builder()
                .id(category.getId())
                .name(category.getName())
                .icon(category.getIcon())
                .color(category.getColor())
                .build();
    }

    private UUID expenseCategory(Transaction transaction) {
        return transaction.getType() == TransactionType.EXPENSE ? transaction.getCategoryId() : null;
    }

    private void discardRolledBackReceipt(java.nio.file.Path directory, String uploadId) {
        for (String extension : List.of(".jpg", ".png", ".webp")) {
            try {
                java.nio.file.Files.deleteIfExists(directory.resolve(uploadId + extension));
            } catch (java.io.IOException error) {
                log.warn("Receipt rollback cleanup failed ({})", error.getClass().getSimpleName());
            }
        }
    }

    /**
     * Upload an attachment/receipt image for a transaction.
     */
    @Transactional(rollbackFor = java.io.IOException.class)
    public TransactionResponse uploadAttachment(UUID userId, UUID transactionId, org.springframework.web.multipart.MultipartFile file) throws java.io.IOException {
        Transaction transaction = transactionRepository.findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> new BusinessException(
                        "Transaction not found", "TRANSACTION_NOT_FOUND", org.springframework.http.HttpStatus.NOT_FOUND));

        FileUploadValidator.ValidatedUpload validated =
                fileUploadValidator.validate(file, FileUploadValidator.Policy.RECEIPT);

        java.nio.file.Path uploadDir = java.nio.file.Paths.get("uploads", "receipts");
        String uploadId = UUID.randomUUID().toString();
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                new org.springframework.transaction.support.TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        if (status == STATUS_ROLLED_BACK) {
                            discardRolledBackReceipt(uploadDir, uploadId);
                        }
                    }
                });
        com.finance.finance.common.upload.ImageCompressionHelper.SavedImage savedImage =
                imageCompressionHelper.saveCompressed(
                        file, uploadDir, uploadId, validated, 1600, 0.85f);

        String receiptUrl = "/uploads/receipts/" + savedImage.filename();
        transaction.setReceiptUrl(receiptUrl);
        transaction.setUploadedReceiptPath(receiptUrl);
        try {
            transactionRepository.saveAndFlush(transaction);
        } catch (org.springframework.dao.OptimisticLockingFailureException error) {
            throw new BusinessException("The transaction changed during upload. Retry with the latest version.",
                    "TRANSACTION_VERSION_CONFLICT", org.springframework.http.HttpStatus.CONFLICT);
        }
        mediaThumbnails.afterCommit(uploadDir.resolve(savedImage.filename()));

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
}
