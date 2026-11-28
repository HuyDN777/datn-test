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

        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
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

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
