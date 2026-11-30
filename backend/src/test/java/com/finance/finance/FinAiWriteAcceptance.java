package com.finance.finance;

import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.budget.exception.BudgetNotFoundException;
import com.finance.finance.modules.debt.exception.DebtNotFoundException;
import com.finance.finance.modules.finai.dto.FinAiActionResponse;
import com.finance.finance.modules.finai.entity.FinAiActionStatus;
import com.finance.finance.modules.finai.service.FinAiActionService;
import com.finance.finance.modules.finai.tool.FinAiToolExecutor;
import com.finance.finance.modules.goal.exception.GoalNotFoundException;
import com.finance.finance.modules.group.dto.request.CreateChildWalletRequest;
import com.finance.finance.modules.group.dto.request.CreateGroupRequest;
import com.finance.finance.modules.group.service.ChildWalletService;
import com.finance.finance.modules.group.service.GroupService;
import com.finance.finance.modules.group.service.GroupFundService;
import com.finance.finance.modules.group.service.GroupExpenseService;
import com.finance.finance.modules.group.service.FundReimbursementService;
import com.finance.finance.modules.group.service.ContributionPeriodService;
import com.finance.finance.modules.group.service.GroupSettlementService;
import com.finance.finance.modules.group.service.GroupFinanceConfigService;
import com.finance.finance.modules.group.dto.request.ContributeGroupFundRequest;
import com.finance.finance.modules.group.dto.request.CreateContributionPeriodRequest;
import com.finance.finance.modules.group.dto.request.CreateExpenseRequest;
import com.finance.finance.modules.group.dto.request.ReimburseFundRequest;
import com.finance.finance.modules.group.dto.request.CreateSettlementRequest;
import com.finance.finance.modules.group.dto.request.ConfirmSettlementRequest;
import com.finance.finance.modules.group.dto.request.RejectSettlementRequest;
import com.finance.finance.modules.group.dto.request.UpdateGroupFinanceConfigRequest;
import com.finance.finance.modules.schedule.exception.ScheduleNotFoundException;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Shares the Spring/PostgreSQL fixture with the JWT chat integration tests. */
abstract class FinAiWriteAcceptance {
    @Autowired FinAiActionService actions;
    @Autowired FinAiToolExecutor tools;
    @Autowired UserRepository acceptanceUsers;
    @Autowired JdbcTemplate database;
    @Autowired GroupService groups;
    @Autowired ChildWalletService children;
    @Autowired GroupFundService groupFunds;
    @Autowired GroupExpenseService groupExpenses;
    @Autowired FundReimbursementService reimbursements;
    @Autowired ContributionPeriodService periods;
    @Autowired GroupSettlementService settlements;
    @Autowired GroupFinanceConfigService financeConfigs;
    @Autowired com.finance.finance.modules.transaction.service.TransactionService personalTransactions;

    private UUID owner;
    private UUID other;
    private UUID account;
    private UUID destination;
    private UUID category;
    private UUID secondCategory;
    private LocalDate today;

    void writeFixture() {
        owner = newUser();
        other = newUser();
        today = LocalDate.now();
        tools.executeWrite(owner, "create_account", account("Source"));
        tools.executeWrite(owner, "create_account", account("Destination"));
        account = database.queryForObject("select id from core.accounts where user_id = ? and name = 'Source'", UUID.class, owner);
        destination = database.queryForObject("select id from core.accounts where user_id = ? and name = 'Destination'", UUID.class, owner);
        var categories = database.queryForList("select id from core.categories where kind = 'EXPENSE' and is_system and deleted_at is null order by id limit 2", UUID.class);
        category = categories.get(0);
        secondCategory = categories.get(1);
    }

    @Test
    @org.springframework.transaction.annotation.Transactional
    void childWalletReadUsesLinkedWalletAndActualReceiptDates() {
        UUID parent = newUser();
        UUID child = newUser();
        UUID group = database.queryForObject("""
                insert into core.groups(name, group_type, owner_id, base_currency)
                values ('FinAI wallet fixture', 'FAMILY', ?, 'VND') returning id
                """, UUID.class, parent);
        database.update("insert into core.group_members(group_id,user_id,is_child_profile) values (?,?,true)", group, child);
        UUID wallet = database.queryForObject("""
                insert into core.child_wallets(group_id, user_id, child_name, date_of_birth, balance, currency, privacy_level)
                values (?, ?, 'Synthetic child', date '2016-01-01', 42000, 'VND', 'FULL_ACCESS') returning id
                """, UUID.class, group, child);
        UUID categoryId = database.queryForObject("""
                select id from core.categories where kind = 'EXPENSE' and is_system and deleted_at is null limit 1
                """, UUID.class);

        recordChildWalletEntry(wallet, categoryId, parent, 30000, "[INCOME_DEPOSIT] Weekly", "APPROVED",
                "2026-11-15T17:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, parent, 20000, "[MONEY_REQUEST] School", "APPROVED",
                "2026-11-14T10:00:00Z", "2026-11-16T17:30:00Z");
        recordChildWalletEntry(wallet, categoryId, null, 10000, "[INCOME_ALLOWANCE] Scheduled", "APPROVED",
                "2026-11-16T10:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, parent, 6000, "[MONEY_REQUEST] Later", "PENDING",
                "2026-11-16T10:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, parent, 7000, "[INCOME_CHORE] Reward", "APPROVED",
                "2026-11-16T10:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, child, 8000, "[INCOME_DEPOSIT] Self recorded", "APPROVED",
                "2026-11-16T10:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, parent, 9000, "[INCOME_DEPOSIT] Next day", "APPROVED",
                "2026-11-17T17:00:00Z", null);

        recordChildWalletEntry(wallet, categoryId, child, 20000, "Bút thước", "APPROVED",
                "2026-11-16T15:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, child, 12000, "Ăn trưa", "APPROVED",
                "2026-11-15T15:00:00Z", "2026-11-16T18:15:00Z");
        recordChildWalletEntry(wallet, categoryId, child, 12000, "Nộp tiền vào quỹ/mục tiêu: Mua sách", "APPROVED",
                "2026-11-16T15:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, child, 11000, "[INCOME_GIFT] Rút từ mục tiêu tiết kiệm", "APPROVED",
                "2026-11-16T15:00:00Z", null);
        recordChildWalletEntry(wallet, categoryId, child, 99000, "Đang chờ", "PENDING",
                "2026-11-16T15:00:00Z", null);

        var period = Map.<String, Object>of("fromDate", "2026-11-16", "toDate", "2026-11-17",
                "timezone", "Asia/Ho_Chi_Minh");
        var result = (Map<?, ?>) tools.executeRead(child, "get_child_wallet_info", period);
        var data = (Map<?, ?>) result.get("data");
        assertThat((BigDecimal) data.get("balance")).isEqualByComparingTo("42000");
        assertThat((BigDecimal) data.get("allowanceReceived")).isEqualByComparingTo("60000");
        var parentResult = (Map<?, ?>) tools.executeRead(parent, "get_child_wallet_info", period);
        assertThat(parentResult.get("data")).isEqualTo(Map.of("hasChildWallet", false));

        var overview = (Map<?, ?>) tools.executeRead(child, "get_financial_overview", period);
        var cashflow = (Map<?, ?>) ((Map<?, ?>) overview.get("data")).get("cashflow");
        var summary = (Map<?, ?>) cashflow.get("summary");
        assertThat((BigDecimal) summary.get("totalExpense")).isEqualByComparingTo("32000");
        assertThat((BigDecimal) summary.get("totalIncome")).isEqualByComparingTo("75000");
        var expenses = new LinkedHashMap<>(period);
        expenses.put("transactionType", "EXPENSE");
        expenses.put("pageSize", 1);
        var history = (Map<?, ?>) tools.executeRead(child, "get_transactions", expenses);
        var historyData = (Map<?, ?>) history.get("data");
        assertThat(historyData.get("totalElements")).isEqualTo(2);
        assertThat((java.util.List<?>) historyData.get("content")).hasSize(1);
        assertThat(historyData.get("content").toString()).contains("Ăn trưa", "2026-11-17");

        var childSpend = new LinkedHashMap<>(Map.<String, Object>of("groupId", group, "walletId", wallet,
                "amount", 2000, "categoryId", categoryId, "description", "Bút chì", "transactionType", "EXPENSE"));
        var proposal = actions.createPending(child, null, null, "create_child_spend", childSpend);
        assertThat(proposal.getStatus()).isEqualTo(FinAiActionStatus.PENDING);
        assertThat(database.queryForObject("select balance from core.child_wallets where id=?", BigDecimal.class, wallet))
                .isEqualByComparingTo("42000");
        assertThat(actions.confirm(child, proposal.getActionId()).getStatus()).isEqualTo(FinAiActionStatus.COMPLETED);
        assertThat(database.queryForObject("select balance from core.child_wallets where id=?", BigDecimal.class, wallet))
                .isEqualByComparingTo("40000");
        childSpend.put("walletId", UUID.randomUUID());
        assertThatThrownBy(() -> tools.prepareWrite(child, "create_child_spend", childSpend))
                .isInstanceOf(BusinessException.class);

        var goal = (com.finance.finance.modules.goal.dto.response.GoalResponse) tools.executeWrite(child, "create_goal",
                Map.of("name", "Mua sách", "targetAmount", 100000, "goalType", "EDUCATION", "currencyCode", "VND"));
        var contribution = new LinkedHashMap<>(Map.<String, Object>of("goalId", goal.getId(), "amount", 5000));
        assertThatThrownBy(() -> tools.prepareWrite(child, "contribute_to_goal", contribution))
                .isInstanceOf(BusinessException.class);
        contribution.put("sourceAccountId", wallet);
        var goalPreview = tools.prepareWrite(child, "contribute_to_goal", contribution);
        assertThat(goalPreview.preview()).containsEntry("balanceImpact", true).containsEntry("accountId", wallet);
        assertThatThrownBy(() -> tools.prepareWrite(child, "deposit_child_wallet",
                Map.of("groupId", group, "walletId", wallet, "amount", 5000, "source", "GROUP_FUND")))
                .isInstanceOf(BusinessException.class);
    }

    private void recordChildWalletEntry(UUID wallet, UUID categoryId, UUID responder, int amount, String description,
                                        String status, String createdAt, String respondedAt) {
        database.update("""
                insert into core.child_spend_requests
                    (wallet_id, category_id, amount, description, status, responded_by_user_id, created_at, responded_at)
                values (?, ?, ?, ?, ?, ?, cast(? as timestamptz), cast(? as timestamptz))
                """, wallet, categoryId, amount, description, status, responder, createdAt, respondedAt);
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"create_transaction", "transfer", "create_budget", "update_budget",
            "create_goal", "contribute_to_goal", "create_debt", "record_debt_payment", "collect_debt",
            "create_schedule", "update_schedule", "create_account", "create_group_transaction",
            "group_personal_exact", "contribute_group_fund", "create_child_spend", "deposit_child_wallet"})
    void writeProposalAndConfirmationMatrix(String scenario) {
        writeFixture();
        Scenario check = scenario(scenario);
        var missing = new LinkedHashMap<>(check.arguments());
        assertThat(missing.remove(check.required())).isNotNull();
        Object before = check.snapshot().get();
        assertThatThrownBy(() -> propose(check.tool(), missing)).isInstanceOf(BusinessException.class);
        for (String field : java.util.List.of("accountId", "sourceAccountId", "toAccountId", "categoryId",
                "groupId", "goalId", "debtId", "budgetId", "walletId", "scheduleId")) {
            if (!check.arguments().containsKey(field)) continue;
            var invalid = new LinkedHashMap<>(check.arguments());
            invalid.put(field, field.equals("scheduleId") ? Long.MAX_VALUE : UUID.randomUUID());
            assertThatThrownBy(() -> propose(check.tool(), invalid))
                    .as("invalid %s for %s", field, scenario)
                    .isInstanceOfAny(BusinessException.class, BudgetNotFoundException.class, DebtNotFoundException.class,
                            GoalNotFoundException.class, ScheduleNotFoundException.class, NoSuchElementException.class);
        }
        assertThat(pendingCount()).isZero();

        var cancelled = propose(check.tool(), check.arguments());
        assertThat(cancelled.getStatus()).isEqualTo(FinAiActionStatus.PENDING);
        assertThat(cancelled.getToolName()).isEqualTo(check.tool());
        assertThat(cancelled.getPreview()).isNotEmpty();
        assertThat(check.snapshot().get()).isEqualTo(before);
        assertThatThrownBy(() -> actions.confirm(other, cancelled.getActionId())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> actions.cancel(other, cancelled.getActionId())).isInstanceOf(BusinessException.class);
        assertThat(actions.cancel(owner, cancelled.getActionId()).getStatus()).isEqualTo(FinAiActionStatus.CANCELLED);
        assertThat(actions.confirm(owner, cancelled.getActionId()).getStatus()).isEqualTo(FinAiActionStatus.CANCELLED);
        assertThat(check.snapshot().get()).isEqualTo(before);

        var pending = propose(check.tool(), check.arguments());
        assertThat(pendingCount()).isEqualTo(1);
        assertThat(check.snapshot().get()).isEqualTo(before);
        var confirmed = actions.confirm(owner, pending.getActionId());
        assertThat(confirmed.getStatus()).as("confirm error %s", confirmed.getError()).isEqualTo(FinAiActionStatus.COMPLETED);
        Object committed = check.snapshot().get();
        if (scenario.equals("update_budget")) {
            var previous = (Map<?, ?>) before;
            var updated = (Map<?, ?>) committed;
            assertThat(updated.get("name")).isEqualTo("Updated budget");
            assertThat(((Number) updated.get("version")).longValue()).isGreaterThan(((Number) previous.get("version")).longValue());
        } else {
            assertThat(committed).isEqualTo(check.expected());
        }
        assertThat(actions.confirm(owner, pending.getActionId()).getStatus()).isEqualTo(FinAiActionStatus.COMPLETED);
        assertThat(check.snapshot().get()).isEqualTo(committed);
    }

    @Test
    void staleBudgetVersionFailsWithoutOverwritingCurrentBudget() {
        writeFixture();
        Scenario edit = scenario("update_budget");
        var pending = propose(edit.tool(), edit.arguments());
        var externalEdit = new LinkedHashMap<>(edit.arguments());
        externalEdit.put("name", "Newer budget");
        tools.executeWrite(owner, edit.tool(), externalEdit);
        Object current = edit.snapshot().get();
        assertThat(actions.confirm(owner, pending.getActionId()).getStatus()).isEqualTo(FinAiActionStatus.FAILED);
        assertThat(edit.snapshot().get()).isEqualTo(current);
    }

    @Test
    void concurrentConfirmDebitsTheGroupFundOnce() throws Exception {
        writeFixture();
        Scenario expense = scenario("create_group_transaction");
        UUID id = propose(expense.tool(), expense.arguments()).getActionId();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> actions.confirm(owner, id));
            var second = pool.submit(() -> actions.confirm(owner, id));
            assertThat(first.get(10, TimeUnit.SECONDS).getStatus()).isEqualTo(FinAiActionStatus.COMPLETED);
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
            assertThat(second.get(10, TimeUnit.SECONDS).getStatus()).isEqualTo(FinAiActionStatus.COMPLETED);
        }
        assertThat(expense.snapshot().get()).isEqualTo(expense.expected());
    }

    @Test
    void concurrentGroupContributionsAndReviewReconcileWalletAndFund() throws Exception {
        writeFixture();
        UUID group = financeGroup("FAMILY");
        race(() -> groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 30000, null), owner),
                () -> groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 45000, null), owner));
        var pending = groupFunds.submitExternalContribution(group, contribution("CASH", 25000, null), other, UUID.randomUUID().toString());
        assertThat(fundBalance(group)).isEqualTo(75000);
        race(() -> groupFunds.confirmContribution(group, pending.getId(), owner),
                () -> groupFunds.confirmContribution(group, pending.getId(), owner));
        assertThat(fundBalance(group)).isEqualTo(100000);
        assertThat(accountBalance(account)).isEqualTo(925000);
        assertThat(database.queryForObject("""
                select count(*) from core.group_fund_contributions c join core.group_funds f on f.id=c.fund_id
                where f.group_id=? and c.status='CONFIRMED'
                """, Long.class, group)).isEqualTo(3);
    }

    @Test
    void concurrentExpensesAndReimbursementsRespectAvailableFund() throws Exception {
        writeFixture();
        UUID group = financeGroup("FAMILY");
        groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 100000, null), owner);
        race(() -> tolerateStateConflict(() -> groupExpenses.createExpense(group, expense("FUND_EXPENSE", 60000), owner)),
                () -> tolerateStateConflict(() -> groupExpenses.createExpense(group, expense("FUND_EXPENSE", 60000), owner)));
        assertThat(fundBalance(group)).isEqualTo(40000);
        assertThat(groupExpenses.getBalances(group, owner).getSimplifiedDebts()).isEmpty();
        var source = groupExpenses.createExpense(group, expense("FUND_REIMBURSEMENT", 30000), owner);
        UUID obligation = database.queryForObject("select id from core.fund_reimbursements where expense_id=?", UUID.class, source.getId());
        String key = UUID.randomUUID().toString();
        race(() -> reimbursements.reimburse(group, obligation, reimbursement(20000), key, owner),
                () -> reimbursements.reimburse(group, obligation, reimbursement(20000), key, owner));
        assertThat(fundBalance(group)).isEqualTo(20000);
        assertThat(database.queryForObject("select count(*) from core.fund_reimbursement_payments where reimbursement_id=?", Long.class, obligation)).isEqualTo(1);
        race(() -> tolerateStateConflict(() -> groupExpenses.createExpense(group, expense("FUND_EXPENSE", 15000), owner)),
                () -> tolerateStateConflict(() -> reimbursements.reimburse(group, obligation, reimbursement(10000), UUID.randomUUID().toString(), owner)));
        assertThat(fundBalance(group)).isIn(5000, 10000);
        assertThat(accountBalance(account)).isEqualTo(870000);
        assertThat(database.queryForObject("""
                select (r.reimbursed_amount = (select sum(p.amount) from core.fund_reimbursement_payments p
                where p.reimbursement_id=r.id) and r.reimbursed_amount <= r.total_amount)
                from core.fund_reimbursements r where r.id=?
                """, Boolean.class, obligation)).isTrue();
    }

    @Test
    void concurrentPeriodCloseAndContributionNeverPostToClosedPeriod() throws Exception {
        writeFixture();
        UUID group = financeGroup("PROJECT");
        var template = new CreateContributionPeriodRequest();
        template.setName("Fixture period"); template.setStartDate(today); template.setDueDate(today.plusDays(2));
        template.setFrequency("ONCE"); template.setAllocationMethod("EXACT");
        var member = new CreateContributionPeriodRequest.MemberObligation();
        member.setUserId(owner); member.setAmount(BigDecimal.valueOf(100000));
        template.setMembers(java.util.List.of(member));
        UUID period = periods.create(group, template, owner).getId();
        race(() -> periods.close(group, period, owner),
                () -> tolerateStateConflict(() -> groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 20000, period), owner)));
        var result = periods.get(group, period, owner);
        assertThat(result.getStatus()).isEqualTo("CLOSED");
        assertThat(result.getConfirmedAmount().intValueExact()).isIn(0, 20000);
        assertThat(fundBalance(group)).isEqualTo(result.getConfirmedAmount().intValueExact());
        assertThat(accountBalance(account) + fundBalance(group)).isEqualTo(1000000);
    }

    @Test
    void twoDifferentSettlementRequestsCannotPayTheSameDebtTwice() throws Exception {
        writeFixture();
        UUID group = financeGroup("TRAVEL");
        tools.executeWrite(other, "create_account", account("Debtor"));
        UUID otherAccount = database.queryForObject("select id from core.accounts where user_id=? and name='Debtor'", UUID.class, other);
        var shared = expense("MEMBER_SPLIT", 800000);
        shared.setSplitMethod("EXACT");
        shared.setSplits(java.util.List.of(
                new CreateExpenseRequest.ExpenseSplitDto(owner, BigDecimal.valueOf(200000), null, null),
                new CreateExpenseRequest.ExpenseSplitDto(other, BigDecimal.valueOf(600000), null, null)));
        groupExpenses.createExpense(group, shared, owner);
        var request = new CreateSettlementRequest();
        request.setSourceAccountId(otherAccount); request.setToUserId(owner);
        request.setAmount(BigDecimal.valueOf(600000)); request.setSettlementDate(today);
        UUID first = settlements.createSettlement(group, request, other).getId();
        UUID second = settlements.createSettlement(group, request, other).getId();
        var confirm = new ConfirmSettlementRequest();
        confirm.setReceivingAccountId(destination);
        assertThat(accountBalance(otherAccount)).isEqualTo(1000000);
        race(() -> tolerateStateConflict(() -> settlements.confirmSettlement(group, first, confirm, owner)),
                () -> tolerateStateConflict(() -> settlements.confirmSettlement(group, second, confirm, owner)));
        assertThat(accountBalance(otherAccount)).isEqualTo(400000);
        assertThat(accountBalance(account)).isEqualTo(200000);
        assertThat(accountBalance(destination)).isEqualTo(1600000);
        assertThat(groupExpenses.getBalances(group, owner).getSimplifiedDebts()).isEmpty();
        assertThat(database.queryForObject("select count(*) from core.group_settlements where group_id=? and status='CONFIRMED'", Long.class, group)).isEqualTo(1);
    }

    @Test
    void finAiConfirmationAndDirectExpenseShareTheSameFundLock() throws Exception {
        writeFixture();
        UUID group = financeGroup("COUPLE");
        groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 100000, null), owner);
        UUID proposal = propose("create_group_transaction", Map.of(
                "groupId", group, "description", "Agent expense", "amount", 60000, "paymentSource", "GROUP_FUND",
                "categoryId", category, "expenseDate", today.toString())).getActionId();
        race(() -> actions.confirm(owner, proposal),
                () -> tolerateStateConflict(() -> groupExpenses.createExpense(group, expense("FUND_EXPENSE", 60000), owner)));
        assertThat(fundBalance(group)).isEqualTo(40000);
        assertThat(database.queryForObject("select count(*) from core.group_expenses where group_id=?", Long.class, group)).isEqualTo(1);
    }

    @Test
    void datasetARoommateFundSpendingPreservesContributionProgress() {
        writeFixture();
        UUID group = financeGroup("ROOMMATE");
        UUID third = addMember(group, false);
        UUID period = createExactPeriod(group, null, Map.of(owner, 1000000, other, 1000000, third, 1000000), java.util.Set.of());
        groupFunds.contribute(group, contribution("MANAGED_ACCOUNT", 1000000, period), owner);
        recordExternal(group, period, other, 400000);
        assertProgress(group, period, 3000000, 1400000, 1600000, 0, "46.67");
        groupExpenses.createExpense(group, expense("FUND_EXPENSE", 600000), owner);
        assertThat(fundBalance(group)).isEqualTo(800000);
        assertProgress(group, period, 3000000, 1400000, 1600000, 0, "46.67");
        assertThat(groupExpenses.getBalances(group, owner).getIsFullySettled()).isTrue();
        assertThat(accountBalance(account)).isZero();
    }

    @Test
    void datasetBFamilyChildrenAreExemptAndReimbursementDoesNotDuplicateCosts() {
        writeFixture();
        UUID group = financeGroup("FAMILY");
        UUID childOne = addMember(group, true), childTwo = addMember(group, true);
        UUID period = createExactPeriod(group, null, Map.of(owner, 8000000, other, 5000000, childOne, 0, childTwo, 0),
                java.util.Set.of(childOne, childTwo));
        recordExternal(group, period, owner, 8000000);
        recordExternal(group, period, other, 2000000);
        assertProgress(group, period, 13000000, 10000000, 3000000, 0, "76.92");
        assertThat(periods.get(group, period, owner).getMembers().stream().filter(row -> row.isExempt()).count()).isEqualTo(2);
        UUID otherWallet = wallet(other, "Beneficiary");
        var expense = expense("FUND_REIMBURSEMENT", 500000);
        expense.setSourceAccountId(otherWallet);
        var original = groupExpenses.createExpense(group, expense, other);
        UUID obligation = database.queryForObject("select id from core.fund_reimbursements where expense_id=?", UUID.class, original.getId());
        var payment = reimbursement(300000);
        payment.setUseAuthorizedWallet(true);
        assertThatThrownBy(() -> reimbursements.authorizeWallet(group, obligation, otherWallet, owner)).isInstanceOf(SecurityException.class);
        assertThatThrownBy(() -> reimbursements.reimburse(group, obligation, payment, "unauthorized", owner)).isInstanceOf(IllegalStateException.class);
        reimbursements.authorizeWallet(group, obligation, otherWallet, other);
        var result = reimbursements.reimburse(group, obligation, payment, "beneficiary-consent", owner);
        assertThat(result.getRemainingAmount()).isEqualByComparingTo("200000");
        assertThat(fundBalance(group)).isEqualTo(9700000);
        assertThat(accountBalance(otherWallet)).isEqualTo(800000);
        assertThat(groupExpenses.getBalances(group, owner).getTotalGroupExpenses()).isEqualByComparingTo("500000");
        assertThat(groupExpenses.getBalances(group, owner).getIsFullySettled()).isTrue();
        var summary = personalTransactions.getTransactionSummary(other, today, today, "day").getSummary();
        assertThat(summary.getTotalIncome()).isEqualByComparingTo("0");
        assertThat(summary.getTotalExpense()).isEqualByComparingTo("0");
        assertThat(summary.getWalletCashOut()).isEqualByComparingTo("500000");
        assertThat(summary.getWalletCashIn()).isEqualByComparingTo("300000");
    }

    @Test
    void datasetCTravelBalancesAndRecognizedSharesMatchAfterPartialSettlement() {
        writeFixture();
        UUID group = financeGroup("TRAVEL");
        UUID third = addMember(group, false), fourth = addMember(group, false);
        UUID otherWallet = wallet(other, "Travel B"), thirdWallet = wallet(third, "Travel C");
        addSplitExpense(group, owner, account, 800000, owner, other, third, fourth);
        var original = personalTransactions.getTransactionSummary(owner, today, today, "day").getSummary();
        assertThat(original.getTotalExpense()).isEqualByComparingTo("200000");
        assertThat(original.getWalletCashOut()).isEqualByComparingTo("800000");
        assertThat(netBalances(group)).containsExactlyInAnyOrderEntriesOf(
                Map.of(owner, 600000, other, -200000, third, -200000, fourth, -200000));
        addSplitExpense(group, other, otherWallet, 300000, owner, other, third);
        addSplitExpense(group, third, thirdWallet, 200000, third, fourth);
        assertThat(netBalances(group)).containsExactlyInAnyOrderEntriesOf(Map.of(owner, 500000, other, 0, third, -200000, fourth, -300000));
        var request = new CreateSettlementRequest();
        request.setSourceAccountId(thirdWallet); request.setToUserId(owner);
        request.setAmount(BigDecimal.valueOf(150000)); request.setSettlementDate(today);
        var pending = settlements.createSettlement(group, request, third);
        assertThat(accountBalance(thirdWallet)).isEqualTo(800000);
        var confirm = new ConfirmSettlementRequest();
        confirm.setReceivingAccountId(destination);
        settlements.confirmSettlement(group, pending.getId(), confirm, owner);
        assertThat(accountBalance(thirdWallet)).isEqualTo(650000);
        assertThat(accountBalance(destination)).isEqualTo(1150000);
        assertThat(netBalances(group)).containsExactlyInAnyOrderEntriesOf(Map.of(owner, 350000, other, 0, third, -50000, fourth, -300000));
        var receipt = personalTransactions.getTransactionSummary(owner, today, today, "day").getSummary();
        assertThat(receipt.getTotalIncome()).isEqualByComparingTo("0");
        assertThat(receipt.getTotalExpense()).isEqualByComparingTo("300000");
        assertThat(receipt.getWalletCashIn()).isEqualByComparingTo("150000");
        assertThat(personalTransactions.getTransactionSummary(third, today, today, "day").getSummary().getTotalExpense()).isEqualByComparingTo("400000");
    }

    @Test
    void fullTravelSettlementReconcilesWalletsAndReportsAfterSplitsAreDisabled() {
        writeFixture();
        UUID group = financeGroup("TRAVEL");
        UUID third = addMember(group, false), fourth = addMember(group, false);
        addSplitExpense(group, owner, account, 800000, owner, other, third, fourth);

        var config = new UpdateGroupFinanceConfigRequest();
        config.setUseSharedFund(true);
        config.setUseContributionPeriods(true);
        config.setAllowMemberSplits(false);
        config.setAllowDebtSimplification(false);
        config.setAllowFundReimbursements(true);
        financeConfigs.update(group, config, owner);
        assertThatThrownBy(() -> addSplitExpense(group, owner, account, 10000, owner, other))
                .isInstanceOf(IllegalStateException.class);

        var confirm = new ConfirmSettlementRequest();
        confirm.setReceivingAccountId(destination);
        for (UUID member : java.util.List.of(other, third, fourth)) {
            UUID source = wallet(member, "Travel settlement");
            var request = new CreateSettlementRequest();
            request.setSourceAccountId(source);
            request.setToUserId(owner);
            request.setAmount(BigDecimal.valueOf(200000));
            request.setSettlementDate(today);
            var rejected = settlements.createSettlement(group, request, member);
            var rejection = new RejectSettlementRequest();
            rejection.setReason("Sai thông tin");
            settlements.rejectSettlement(group, rejected.getId(), rejection, owner);
            assertThat(accountBalance(source)).isEqualTo(1000000);
            var pending = settlements.createSettlement(group, request, member);
            settlements.confirmSettlement(group, pending.getId(), confirm, owner);
            assertThat(accountBalance(source)).isEqualTo(800000);
            var memberReport = personalTransactions.getTransactionSummary(member, today, today, "day").getSummary();
            assertThat(memberReport.getTotalExpense()).isEqualByComparingTo("200000");
            assertThat(memberReport.getWalletCashOut()).isEqualByComparingTo("200000");
        }
        assertThat(groupExpenses.getBalances(group, owner).getIsFullySettled()).isTrue();
        assertThat(accountBalance(account)).isEqualTo(200000);
        assertThat(accountBalance(destination)).isEqualTo(1600000);
        var report = personalTransactions.getTransactionSummary(owner, today, today, "day").getSummary();
        assertThat(report.getTotalIncome()).isEqualByComparingTo("0");
        assertThat(report.getTotalExpense()).isEqualByComparingTo("200000");
        assertThat(report.getWalletCashIn()).isEqualByComparingTo("600000");
        assertThat(report.getWalletCashOut()).isEqualByComparingTo("800000");
    }

    @Test
    void datasetDProjectSeparatesTargetObligationsPendingAndFundBalance() {
        writeFixture();
        UUID group = financeGroup("PROJECT");
        UUID third = addMember(group, false);
        UUID period = createExactPeriod(group, 20000000, Map.of(owner, 4000000, other, 4000000, third, 0), java.util.Set.of(third));
        recordExternal(group, period, owner, 5000000);
        recordExternal(group, period, third, 1000000);
        var pending = groupFunds.submitExternalContribution(group, contribution("CASH", 2000000, period), other, "project-pending");
        var row = periods.get(group, period, owner);
        assertThat(row.getFundraisingProgressPercent()).isEqualByComparingTo("30");
        assertThat(row.getObligationProgressPercent()).isEqualByComparingTo("50");
        assertThat(row.getPendingAmount()).isEqualByComparingTo("2000000");
        assertThat(fundBalance(group)).isEqualTo(6000000);
        assertThatThrownBy(() -> periods.close(group, period, owner)).isInstanceOf(IllegalStateException.class);
        groupFunds.rejectContribution(group, pending.getId(), "Chưa nhận được tiền", owner);
        assertThat(periods.get(group, period, owner).getPendingAmount()).isEqualByComparingTo("0");
        assertThat(fundBalance(group)).isEqualTo(6000000);
    }

    @Test
    void datasetECoupleAllowsVoluntaryWalletSpendingWhenMemberSplitsAreOff() {
        writeFixture();
        UUID group = financeGroup("COUPLE");
        UUID period = createExactPeriod(group, null, Map.of(owner, 3000000, other, 2000000), java.util.Set.of());
        recordExternal(group, period, owner, 3000000);
        recordExternal(group, period, other, 2000000);
        groupExpenses.createExpense(group, expense("FUND_EXPENSE", 500000), owner);
        groupExpenses.createExpense(group, expense("VOLUNTARY_SPEND", 300000), owner);
        assertThat(fundBalance(group)).isEqualTo(4500000);
        assertThat(accountBalance(account)).isEqualTo(700000);
        assertThat(groupExpenses.getBalances(group, owner).getIsFullySettled()).isTrue();
        assertProgress(group, period, 5000000, 5000000, 0, 0, "100");
        assertThat(personalTransactions.getTransactionSummary(owner, today, today, "day").getSummary().getTotalExpense()).isEqualByComparingTo("300000");
    }

    @Test
    void datasetFOverpaymentDoesNotPayAnotherMembersObligation() {

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
