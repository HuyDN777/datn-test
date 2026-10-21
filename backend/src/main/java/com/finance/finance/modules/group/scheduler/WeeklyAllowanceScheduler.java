package com.finance.finance.modules.group.scheduler;

import com.finance.finance.common.enums.CategoryKind;
import com.finance.finance.common.enums.SpendRequestStatus;
import com.finance.finance.common.enums.TransactionSource;
import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.group.entity.ChildSpendRequest;
import com.finance.finance.modules.group.entity.ChildWallet;
import com.finance.finance.modules.group.entity.GroupExpense;
import com.finance.finance.modules.group.entity.GroupFund;
import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.group.repository.GroupExpenseRepository;
import com.finance.finance.modules.group.repository.GroupFundRepository;
import com.finance.finance.modules.transaction.entity.Transaction;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

@Slf4j
@Component
@RequiredArgsConstructor
public class WeeklyAllowanceScheduler {

    private final ChildWalletRepository walletRepository;
    private final ChildSpendRequestRepository spendRequestRepository;
    private final AccountRepository accountRepository;
    private final TransactionRepository transactionRepository;
    private final com.finance.finance.modules.notification.engine.BudgetAlerts budgetAlerts;
    private final CategoryRepository categoryRepository;
    private final GroupFundRepository groupFundRepository;
    private final GroupExpenseRepository groupExpenseRepository;
    private final com.finance.finance.modules.notification.engine.NotificationInbox inbox;
    private final org.springframework.transaction.PlatformTransactionManager transactions;

    /**
     * Chạy mỗi ngày lúc 6:00 sáng để kiểm tra và cấp tiền tiêu vặt hàng tuần
     */
    @Scheduled(cron = "0 0 6 * * *", zone = "Asia/Ho_Chi_Minh")
    public void processWeeklyAllowances() {
        LocalDate today = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        UUID after = new UUID(0,0);
        var tx = new org.springframework.transaction.support.TransactionTemplate(transactions);
        List<UUID> batch;
        do {
            batch = walletRepository.findAllowanceCandidates(after,today,
                    org.springframework.data.domain.PageRequest.of(0,100));
            for (UUID id : batch) {
                try {
                    tx.executeWithoutResult(status -> walletRepository.findActiveForUpdate(id)
                            .ifPresent(wallet -> {
                                if (wallet.getWeeklyAllowance()!=null && wallet.getWeeklyAllowance().signum()>0
                                        && (wallet.getNextAllowanceDate()==null || !wallet.getNextAllowanceDate().isAfter(today))) {
                                    processAllowanceForWallet(wallet,today);
                                }
                            }));
                } catch (RuntimeException failure) {
                    log.warn("weekly_allowance_failed wallet_id={} error_type={}",id,failure.getClass().getSimpleName());
                }
                after=id;
            }
        } while (batch.size()==100);
    }

    private void processAllowanceForWallet(ChildWallet wallet, LocalDate today) {
        LocalDate dueDate = wallet.getNextAllowanceDate()==null ? today : wallet.getNextAllowanceDate();
        BigDecimal allowanceAmount = wallet.getWeeklyAllowance();
        String source = wallet.getAllowanceSource();
        UUID sourceAccountId = wallet.getAllowanceAccountId();
        
        // Tìm category FAMILY cho giao dịch
        UUID familyCategory = categoryRepository.findByCode("FAMILY")
                .map(Category::getId)
                .orElseGet(() -> categoryRepository.findSystemCategories()
                        .stream()
                        .filter(c -> c.getKind() == CategoryKind.EXPENSE)
                        .findFirst()
                        .map(Category::getId)
                        .orElse(null));

        // Xử lý trừ tiền từ nguồn
        if ("GROUP_FUND".equalsIgnoreCase(source)) {
            processGroupFundAllowance(wallet, allowanceAmount, familyCategory);
        } else if ("PERSONAL_ACCOUNT".equalsIgnoreCase(source) && sourceAccountId != null) {
            processPersonalAccountAllowance(wallet, allowanceAmount, sourceAccountId, familyCategory);
        } else {
            log.warn("Invalid allowance source configuration for wallet {}: source={}, accountId={}", 
                    wallet.getId(), source, sourceAccountId);
            return;
        }

        // Cộng tiền vào ví bé
        wallet.setBalance(wallet.getBalance().add(allowanceAmount));
        
        // Tính ngày cấp tiền tiếp theo (sau 7 ngày)
        LocalDate nextDate = today.plusWeeks(1);
        wallet.setNextAllowanceDate(nextDate);
        wallet.setUpdatedAt(LocalDateTime.now());
        walletRepository.save(wallet);

        // Ghi lại lịch sử nhận tiền tiêu vặt vào ví bé
        ChildSpendRequest allowanceRecord = ChildSpendRequest.builder()
                .walletId(wallet.getId())
                .amount(allowanceAmount)
                .categoryId(familyCategory)
                .description("[INCOME_ALLOWANCE] Tiền tiêu vặt hàng tuần")
                .status(SpendRequestStatus.APPROVED)
                .respondedByUserId(null) // System auto
                .respondedAt(LocalDateTime.now())
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
        spendRequestRepository.save(allowanceRecord);

        // Gửi thông báo cho bé (nếu có tài khoản)
        if (wallet.getUserId() != null) {
            inbox.write(new com.finance.finance.modules.notification.engine.NotificationInbox.Draft(
                    wallet.getUserId(),com.finance.finance.common.enums.NotificationType.CHILD_MONEY_RECEIVED,
                    com.finance.finance.common.enums.NotificationPriority.NORMAL,"Bạn nhận được tiền tiêu vặt tuần này! 💰",
                    "Tiền tiêu vặt hàng tuần " + String.format("%,d", allowanceAmount.longValue()) + "đ đã được cộng vào ví của bạn.",
                    "/groups?groupId=" + wallet.getGroupId() + "&tab=CHILD_WALLETS&walletId=" + wallet.getId(),
                    "Xem ví của em",null,"WEEKLY_ALLOWANCE:" + wallet.getId() + ":" + dueDate),null);
        }

        log.info("Successfully processed allowance for wallet {}. Next allowance date: {}", 
                wallet.getId(), nextDate);
    }

    private void processGroupFundAllowance(ChildWallet wallet, BigDecimal amount, UUID categoryId) {
        GroupFund fund = groupFundRepository.findByGroupIdForUpdate(wallet.getGroupId())
                .orElseThrow(() -> new IllegalStateException(
                        "Nhóm chưa có quỹ chung để cấp tiền tiêu vặt cho ví " + wallet.getChildName()));
        
        if (fund.getBalance().compareTo(amount) < 0) {
            throw new IllegalStateException(
                    "Số dư quỹ nhóm không đủ để cấp tiền tiêu vặt cho " + wallet.getChildName());
        }
        
        fund.setBalance(fund.getBalance().subtract(amount));
        groupFundRepository.save(fund);

        // Ghi nhận khoản chi từ quỹ nhóm
        GroupExpense expense = GroupExpense.builder()
                .groupId(wallet.getGroupId())
                .description("Tiền tiêu vặt hàng tuần cho " + wallet.getChildName() + " (tự động)")
                .amount(amount)
                .currency("VND")
                .paidByUserId(null) // System auto
                .createdByUserId(null) // System auto
                .paymentSource("GROUP_FUND")
                .financialPurpose(com.finance.finance.common.enums.GroupExpensePurpose.FUND_EXPENSE)
                .categoryId(categoryId)
                .splitMethod(com.finance.finance.common.enums.SplitMethod.EQUAL)
                .expenseDate(LocalDate.now())
                .build();
        groupExpenseRepository.save(expense);
        

    }

    private void processPersonalAccountAllowance(ChildWallet wallet, BigDecimal amount, 
                                                  UUID accountId, UUID categoryId) {
        Account account = accountRepository.findById(accountId)
                .orElseThrow(() -> new IllegalStateException(
                        "Không tìm thấy ví nguồn để cấp tiền tiêu vặt cho " + wallet.getChildName()));
        
        if (account.getBalance().compareTo(amount) < 0) {
            throw new IllegalStateException(
                    "Số dư ví nguồn không đủ để cấp tiền tiêu vặt cho " + wallet.getChildName());
        }
        
        account.setBalance(account.getBalance().subtract(amount));
        accountRepository.save(account);

        // Ghi nhận giao dịch chi tiêu của bố mẹ
        Transaction parentTx = Transaction.builder()
                .userId(account.getUserId())
                .accountId(account.getId())
                .categoryId(categoryId)
                .type(TransactionType.EXPENSE)
                .amount(amount)
                .currencyCode(account.getCurrencyCode())
                .exchangeRate(BigDecimal.ONE)
                .baseAmount(amount)
                .occurredAt(java.time.Instant.now())
                .occurredDate(LocalDate.now())
                .descriptionRaw("Tiền tiêu vặt hàng tuần cho " + wallet.getChildName() + " (tự động)")
                .source(TransactionSource.MANUAL)
                .build();
        transactionRepository.save(parentTx);
        budgetAlerts.evaluate(parentTx.getUserId(),parentTx.getCategoryId());
        
        log.info("Deducted {} from personal account {} for wallet {}", 
                amount, accountId, wallet.getId());
    }
}
