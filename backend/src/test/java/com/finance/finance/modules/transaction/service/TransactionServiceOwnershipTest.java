package com.finance.finance.modules.transaction.service;

import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.account.exception.AccountNotFoundException;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.budget.repository.BudgetItemRepository;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.debt.repository.DebtPaymentRepository;
import com.finance.finance.modules.debt.repository.DebtRepository;
import com.finance.finance.modules.goal.repository.GoalContributionRepository;
import com.finance.finance.modules.goal.repository.GoalRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.group.repository.GroupExpenseRepository;
import com.finance.finance.modules.group.repository.GroupFundContributionRepository;
import com.finance.finance.modules.group.repository.FundReimbursementPaymentRepository;
import com.finance.finance.modules.group.repository.GroupSettlementRepository;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.notification.engine.BudgetAlerts;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import com.finance.finance.modules.transaction.dto.request.CreateTransactionRequest;
import com.finance.finance.modules.schedule.repository.ScheduleOccurrenceRepository;
import com.finance.finance.modules.transaction.dto.request.UpdateTransactionRequest;
import com.finance.finance.modules.transaction.entity.Transaction;
import com.finance.finance.modules.transaction.mapper.TransactionMapper;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import com.finance.finance.common.upload.FileUploadValidator;
import com.finance.finance.common.upload.ImageCompressionHelper;
import com.finance.finance.modules.goal.entity.Goal;
import com.finance.finance.modules.goal.entity.GoalContribution;
import org.springframework.data.domain.Pageable;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicReference;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TransactionServiceOwnershipTest {

    @Mock TransactionRepository transactionRepository;
    @Mock TransactionMapper transactionMapper;
    @Mock AccountRepository accountRepository;
    @Mock CategoryRepository categoryRepository;
    @Mock FileUploadValidator fileUploadValidator;
    @Mock ImageCompressionHelper imageCompressionHelper;
    @Mock BudgetItemRepository budgetItemRepository;
    @Mock NotificationService notificationService;
    @Mock BudgetAlerts budgetAlerts;
    @Mock ChildWalletRepository childWalletRepository;
    @Mock ReceiptRepository receiptRepository;
    @Mock GoalContributionRepository goalContributionRepository;
    @Mock GoalRepository goalRepository;
    @Mock DebtPaymentRepository debtPaymentRepository;
    @Mock DebtRepository debtRepository;
    @Mock GroupExpenseRepository groupExpenseRepository;
    @Mock GroupFundContributionRepository groupFundContributionRepository;
    @Mock FundReimbursementPaymentRepository groupReimbursementPayments;
    @Mock GroupSettlementRepository groupSettlementRepository;
    @Mock ScheduleOccurrenceRepository scheduleOccurrenceRepository;

    @InjectMocks TransactionService service;

    @Test
    void requiresAnOwnedReceiptBeforeCreatingAnOcrLinkedTransaction() {
        UUID userId = UUID.randomUUID();
        UUID receiptId = UUID.randomUUID();
        CreateTransactionRequest request = CreateTransactionRequest.builder()
                .accountId(UUID.randomUUID())
                .categoryId(UUID.randomUUID())
                .transactionType(TransactionType.EXPENSE)
                .transactionDate(LocalDate.now())
                .amount(BigDecimal.ONE)
                .receiptId(receiptId)
                .build();

        when(childWalletRepository.findByUserId(userId)).thenReturn(Optional.empty());
        when(receiptRepository.findByIdAndUserId(receiptId, userId)).thenReturn(Optional.empty());

        assertThrows(BusinessException.class, () -> service.createTransaction(userId, request));

        verify(accountRepository, never()).save(any());
        verify(transactionRepository, never()).save(any());
    }

    @Test
    void failedAttachmentPersistenceRemovesOnlyTheFileCreatedByThatAttempt() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID id = UUID.randomUUID();
        Transaction transaction = Transaction.builder().id(id).userId(owner).receiptUrl("/uploads/receipts/old.jpg").build();
        var upload = new MockMultipartFile("file", "receipt.jpg", "image/jpeg", new byte[] {1});
        var mime = new FileUploadValidator.ValidatedUpload("image/jpeg", ".jpg");
        var generated = new AtomicReference<Path>();
        when(transactionRepository.findByIdAndUserId(id, owner)).thenReturn(Optional.of(transaction));
        when(fileUploadValidator.validate(upload, FileUploadValidator.Policy.RECEIPT)).thenReturn(mime);
        when(imageCompressionHelper.saveCompressed(org.mockito.ArgumentMatchers.eq(upload), any(), any(),
                org.mockito.ArgumentMatchers.eq(mime), org.mockito.ArgumentMatchers.eq(1600), org.mockito.ArgumentMatchers.eq(0.85f)))
                .thenAnswer(call -> {
                    Path path = ((Path) call.getArgument(1)).resolve(call.getArgument(2) + ".jpg");
                    Files.createDirectories(path.getParent());
                    Files.write(path, new byte[] {1});
                    generated.set(path);
                    return new ImageCompressionHelper.SavedImage(path.getFileName().toString(), "image/jpeg", 1, 1, 1);
                });
        when(transactionRepository.saveAndFlush(transaction)).thenThrow(new IllegalStateException("database write failed"));

        TransactionSynchronizationManager.initSynchronization();
        try {
            assertThrows(IllegalStateException.class, () -> service.uploadAttachment(owner, id, upload));
            org.junit.jupiter.api.Assertions.assertTrue(Files.exists(generated.get()));
            TransactionSynchronizationManager.getSynchronizations().forEach(
                    synchronization -> synchronization.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
            org.junit.jupiter.api.Assertions.assertFalse(Files.exists(generated.get()));
            verify(accountRepository, never()).save(any());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
            if (generated.get() != null) Files.deleteIfExists(generated.get());
        }
    }

    @Test
    void rejectsForeignReplacementAccountBeforeRevertingBalance() {
        UUID userId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID foreignAccountId = UUID.randomUUID();
        Transaction transaction = expense(userId, UUID.randomUUID(), UUID.randomUUID(), new BigDecimal("100.00"));
        UpdateTransactionRequest request = UpdateTransactionRequest.builder()
                .accountId(foreignAccountId)
                .version(0L)
                .build();

        when(transactionRepository.findByIdAndUserId(transactionId, userId)).thenReturn(Optional.of(transaction));
        when(accountRepository.findByIdAndUserId(foreignAccountId, userId)).thenReturn(Optional.empty());

        assertThrows(AccountNotFoundException.class,
                () -> service.updateTransaction(userId, transactionId, request));

        verify(accountRepository, never()).save(any());
        verify(transactionRepository, never()).save(any());
    }

    @Test
    void rejectsForeignCategoryBeforeRevertingBalance() {
        UUID userId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID accountId = UUID.randomUUID();
        UUID foreignCategoryId = UUID.randomUUID();
        Transaction transaction = expense(userId, accountId, UUID.randomUUID(), new BigDecimal("100.00"));
        Account account = Account.builder().id(accountId).userId(userId).balance(new BigDecimal("900.00")).build();
        UpdateTransactionRequest request = UpdateTransactionRequest.builder()
                .categoryId(foreignCategoryId)
                .version(0L)
                .build();

        when(transactionRepository.findByIdAndUserId(transactionId, userId)).thenReturn(Optional.of(transaction));
        when(accountRepository.findByIdAndUserId(accountId, userId)).thenReturn(Optional.of(account));
        when(categoryRepository.findByIdAndUserIdOrSystem(foreignCategoryId, userId)).thenReturn(Optional.empty());

        assertThrows(BusinessException.class,
                () -> service.updateTransaction(userId, transactionId, request));

        assertEquals(new BigDecimal("900.00"), account.getBalance());
        verify(accountRepository, never()).save(any());
        verify(transactionRepository, never()).save(any());
    }

    @Test
    void rejectsForeignTransferDestinationBeforeRevertingEitherAccount() {
        UUID userId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID sourceAccountId = UUID.randomUUID();
        UUID oldDestinationId = UUID.randomUUID();
        UUID foreignDestinationId = UUID.randomUUID();
        Account source = Account.builder().id(sourceAccountId).userId(userId).balance(new BigDecimal("900.00")).build();
        Transaction transaction = Transaction.builder()
                .id(transactionId)
                .userId(userId)
                .accountId(sourceAccountId)
                .toAccountId(oldDestinationId)
                .type(TransactionType.TRANSFER)
                .amount(new BigDecimal("100.00"))
                .toAmount(new BigDecimal("100.00"))
                .baseAmount(new BigDecimal("100.00"))
                .exchangeRate(BigDecimal.ONE)
                .version(0L)
                .build();
        UpdateTransactionRequest request = UpdateTransactionRequest.builder()
                .toAccountId(foreignDestinationId)
                .version(0L)
                .build();

        when(transactionRepository.findByIdAndUserId(transactionId, userId)).thenReturn(Optional.of(transaction));
        when(accountRepository.findByIdAndUserId(sourceAccountId, userId)).thenReturn(Optional.of(source));
        when(accountRepository.findByIdAndUserId(foreignDestinationId, userId)).thenReturn(Optional.empty());

        assertThrows(AccountNotFoundException.class,
                () -> service.updateTransaction(userId, transactionId, request));

        assertEquals(new BigDecimal("900.00"), source.getBalance());
        verify(accountRepository, never()).save(any());
        verify(transactionRepository, never()).save(any());
    }

    @Test
    void movingExpenseBetweenOwnedAccountsKeepsBalancesConsistent() {
        UUID userId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID oldAccountId = UUID.randomUUID();
        UUID newAccountId = UUID.randomUUID();
        UUID categoryId = UUID.randomUUID();
        Transaction transaction = expense(userId, oldAccountId, categoryId, new BigDecimal("100.00"));
        Account oldAccount = Account.builder().id(oldAccountId).userId(userId).balance(new BigDecimal("900.00")).build();
        Account newAccount = Account.builder().id(newAccountId).userId(userId).balance(new BigDecimal("500.00")).build();
        Category category = Category.builder().id(categoryId).build();
        UpdateTransactionRequest request = UpdateTransactionRequest.builder()
                .accountId(newAccountId)
                .amount(new BigDecimal("50.00"))
                .version(0L)
                .build();

        when(transactionRepository.findByIdAndUserId(transactionId, userId)).thenReturn(Optional.of(transaction));
        when(accountRepository.findByIdAndUserId(oldAccountId, userId)).thenReturn(Optional.of(oldAccount));
        when(accountRepository.findByIdAndUserId(newAccountId, userId)).thenReturn(Optional.of(newAccount));
        when(categoryRepository.findByIdAndUserIdOrSystem(categoryId, userId)).thenReturn(Optional.of(category));
        when(transactionRepository.save(any(Transaction.class))).thenAnswer(invocation -> invocation.getArgument(0));

        service.updateTransaction(userId, transactionId, request);

        assertEquals(new BigDecimal("1000.00"), oldAccount.getBalance());
        assertEquals(new BigDecimal("450.00"), newAccount.getBalance());
        assertEquals(newAccountId, transaction.getAccountId());
        assertEquals(new BigDecimal("50.00"), transaction.getAmount());
    }

    @Test
    void deleteTransactionPropagatesGoalSyncFailureForRollback() {
        UUID userId = UUID.randomUUID();
        UUID accountId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        Transaction transaction = expense(userId, accountId, UUID.randomUUID(), new BigDecimal("100.00"));
        transaction.setId(transactionId);

        Account account = Account.builder()
                .id(accountId)
                .userId(userId)
                .balance(new BigDecimal("500.00"))
                .build();
        Goal goal = Goal.builder()
                .id(UUID.randomUUID())
                .userId(userId)
                .name("Quỹ khẩn cấp")
                .currentAmount(new BigDecimal("200.00"))
                .build();
        GoalContribution contrib = GoalContribution.builder()
                .id(UUID.randomUUID())
                .goal(goal)
                .transactionId(transactionId)
                .amount(new BigDecimal("100.00"))
                .build();

        when(transactionRepository.findByIdAndUserId(transactionId, userId)).thenReturn(Optional.of(transaction));
        when(accountRepository.findByIdAndUserId(accountId, userId)).thenReturn(Optional.of(account));
        when(goalContributionRepository.findByTransactionId(transactionId)).thenReturn(Optional.of(contrib));
        when(goalRepository.save(any(Goal.class))).thenThrow(new IllegalStateException("DB sync error"));

        assertThrows(IllegalStateException.class, () -> service.deleteTransaction(userId, transactionId, 0L));
    }

    @Test
    void getTransactionSummaryBatchesCategoryLookupInsteadOfNPlusOne() {
        UUID userId = UUID.randomUUID();
        UUID cat1 = UUID.randomUUID();
        UUID cat2 = UUID.randomUUID();
        java.time.LocalDate from = java.time.LocalDate.of(2026, 11, 1);
        java.time.LocalDate to = java.time.LocalDate.of(2026, 11, 30);

        when(transactionRepository.getRecognizedSummary(userId, from, to, null))
                .thenReturn(new Object[]{BigDecimal.ZERO, new BigDecimal("300000"), 2L});
        when(transactionRepository.getRecognizedCategories(userId, from, to, null))
                .thenReturn(java.util.List.of(
                        new Object[]{cat1, new BigDecimal("200000"), 1L, new BigDecimal("200000")},
                        new Object[]{cat2, new BigDecimal("100000"), 1L, new BigDecimal("100000")}
                ));
        when(categoryRepository.findAllById(any())).thenReturn(java.util.List.of(
                Category.builder().id(cat1).name("Ăn uống").build(),
                Category.builder().id(cat2).name("Di chuyển").build()
        ));

        var summary = service.getTransactionSummary(userId, from, to, "day", null);

        assertEquals(2, summary.getByCategory().size());
        assertEquals("Ăn uống", summary.getByCategory().get(0).getCategoryName());
        assertEquals("Di chuyển", summary.getByCategory().get(1).getCategoryName());
        verify(categoryRepository).findAllById(any());
        verify(categoryRepository, never()).findById(any());
    }

    private Transaction expense(UUID userId, UUID accountId, UUID categoryId, BigDecimal amount) {
        return Transaction.builder()
                .id(UUID.randomUUID())
                .userId(userId)
                .accountId(accountId)
                .categoryId(categoryId)
                .type(TransactionType.EXPENSE)
                .amount(amount)
                .baseAmount(amount)
                .exchangeRate(BigDecimal.ONE)
                .version(0L)
                .build();
    }
}
