package com.finance.finance;

import com.finance.finance.common.enums.AccountType;
import com.finance.finance.common.enums.GoalType;
import com.finance.finance.common.enums.TransactionType;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.budget.dto.request.UpdateBudgetItemRequest;
import com.finance.finance.modules.budget.service.BudgetService;
import com.finance.finance.modules.debt.service.DebtService;
import com.finance.finance.modules.goal.dto.request.ContributeRequest;
import com.finance.finance.modules.goal.dto.request.UpdateGoalRequest;
import com.finance.finance.modules.goal.dto.request.WithdrawGoalRequest;
import com.finance.finance.modules.group.scheduler.WeeklyAllowanceScheduler;
import com.finance.finance.modules.goal.dto.request.CreateGoalRequest;
import com.finance.finance.modules.goal.service.GoalService;
import com.finance.finance.modules.notification.engine.NotificationEvent;
import com.finance.finance.modules.notification.engine.NotificationJobClock;
import com.finance.finance.modules.notification.engine.NotificationOutbox;
import com.finance.finance.modules.notification.engine.NotificationWorker;
import com.finance.finance.modules.notification.scheduler.DailyNotificationScheduler;
import com.finance.finance.modules.transaction.dto.request.CreateTransactionRequest;
import com.finance.finance.modules.transaction.service.TransactionService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.*;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.doReturn;

@TestPropertySource(properties={"app.notifications.worker-enabled=false","app.notifications.scheduler-enabled=false"})
@EnabledIfEnvironmentVariable(named="FINORA_PHASE1_PG_PORT",matches="[0-9]{2,5}")
class MessagingPhaseThreePostgresTest extends MessagingPhaseOnePostgresTest {
    private static final ZoneId ZONE=ZoneId.of("Asia/Ho_Chi_Minh");
    @MockitoSpyBean NotificationOutbox outbox;
    @MockitoSpyBean NotificationJobClock jobClock;
    @Autowired NotificationWorker worker;
    @Autowired PlatformTransactionManager transactions;
    @Autowired DailyNotificationScheduler scheduler;
    @Autowired GoalService goals;
    @Autowired BudgetService budgets;
    @Autowired DebtService debts;
    @Autowired WeeklyAllowanceScheduler allowances;
    @Autowired TransactionService ledger;

    @Test
    void businessRollbackAndConcurrentClaimWithLeaseFencing() throws Exception {
        var tx=new TransactionTemplate(transactions);
        UUID discarded=tx.execute(status -> {
            UUID expense=insertExpense();
            outbox.enqueueGroupExpense(expense,group,author.getId());
            status.setRollbackOnly();
            return expense;
        });
        assertThat(id(discarded)).isNull();
        assertThat(db.queryForObject("SELECT count(*) FROM core.group_expenses WHERE id=?",Long.class,discarded)).isZero();

        UUID expense=enqueue();
        UUID event=id(expense);
        var claims=parallel(() -> outbox.claim(UUID.randomUUID(),1,60),() -> outbox.claim(UUID.randomUUID(),1,60))
                .stream().flatMap(List::stream).filter(claim -> claim.id().equals(event)).toList();
        assertThat(claims).hasSize(1);
        var stale=claims.getFirst();
        assertThat(stale.id()).isEqualTo(event);
        db.update("UPDATE core.notification_outbox SET lease_until=now()-interval '1 sec', next_attempt_at=now()-interval '1 sec' WHERE id=?",event);
        var owner=claim(event);
        assertThat(owner.token()).isNotEqualTo(stale.token());
        assertThat(outbox.complete(stale,null)).isFalse();
        assertThat(outbox.fail(stale,"TEST_STALE",0,true)).isFalse();
        worker.execute(stale);
        assertThat(inbox(event)).isZero();
        worker.execute(owner);
        assertThat(state(event)).isEqualTo("DONE");
        assertThat(inbox(event)).isEqualTo(1);
        assertThat(db.queryForList("SELECT user_id FROM core.notifications WHERE outbox_event_id=?",UUID.class,event))
                .containsExactly(reader.getId());
        assertThat(db.queryForObject("SELECT jsonb_exists(payload,'amount') FROM core.notification_outbox WHERE id=?",Boolean.class,event)).isFalse();
        assertThat(db.queryForObject("SELECT count(*) FROM core.group_expenses WHERE id=?",Long.class,expense)).isEqualTo(1L);
    }

    @Test
    void afterInsertFailureRollsBackInboxExhaustsRetriesAndReplaysOnce() {
        UUID event=id(enqueue());
        for(int attempt=1; attempt<=6; attempt++){
            var claim=claim(event);
            doThrow(new IllegalStateException("Injected finalization failure")).when(outbox).complete(eq(claim),isNull());
            worker.execute(claim);
            assertThat(inbox(event)).isZero();
            assertThat(state(event)).isEqualTo(attempt==6?"DEAD":"PENDING");
            db.update("UPDATE core.notification_outbox SET next_attempt_at=now()-interval '1 sec' WHERE id=?",event);
        }
        assertThat(outbox.replay(event)).isTrue();
        var next=claim(event);
        doCallRealMethod().when(outbox).complete(eq(next),isNull());
        worker.execute(next);
        assertThat(inbox(event)).isEqualTo(1);
        db.update("UPDATE core.notifications SET deleted_at=now() WHERE outbox_event_id=?",event);
        db.update("UPDATE core.notification_outbox SET status='DEAD' WHERE id=?",event);
        assertThat(outbox.replay(event)).isTrue();
        worker.execute(claim(event));
        assertThat(state(event)).isEqualTo("DONE");
        assertThat(inbox(event)).isEqualTo(1);
        assertThat(db.queryForObject("SELECT count(*) FROM core.notifications WHERE outbox_event_id=? AND deleted_at IS NULL",Long.class,event)).isZero();
    }

    @Test
    void rejectsFormerMembersOptOutAndLateJoiners() {
        UUID event=id(enqueue());
        db.update("DELETE FROM core.group_members WHERE group_id=? AND user_id=?",group,reader.getId());
        db.update("INSERT INTO core.group_members(group_id,user_id,joined_at) VALUES (?,?,now()+interval '1 second')",group,outsider.getId());
        worker.execute(claim(event));
        assertThat(inbox(event)).isZero();

        db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)",group,reader.getId());
        UUID second=id(enqueue());
        db.update("INSERT INTO core.user_notification_settings(user_id,group_expense_notify) VALUES (?,false)",reader.getId());
        worker.execute(claim(second));
        assertThat(inbox(second)).isZero();
        assertThat(state(second)).isEqualTo("DONE");
    }

    @Test
    void schedulerEnqueuesLatestMissedSlotOnceAndLimitsReplay() {
        var time=ZonedDateTime.of(2026,2,3,21,0,0,0,ZONE);
        scheduler.catchUpAt(time);
        scheduler.catchUpAt(time);
        String key="DAILY_EXPENSE:2026-02-03";
        UUID event=db.queryForObject("SELECT id FROM core.notification_outbox WHERE business_key=?",UUID.class,key);
        assertThat(outbox.enqueueSlot(new NotificationEvent.JobSlot(NotificationEvent.Job.DAILY_EXPENSE,time.toLocalDate(),null))).isFalse();
        assertThat(db.queryForObject("SELECT count(*) FROM core.notification_outbox WHERE business_key='DAILY_EXPENSE:2026-02-02'",Long.class)).isZero();
        db.update("UPDATE core.notification_outbox SET next_attempt_at=now()-interval '1 hour' WHERE id=?",event);
        worker.execute(claim(event));
        assertThat(state(event)).isEqualTo("DONE");
        assertThat(inbox(event)).isZero();
        db.update("UPDATE core.notification_outbox SET next_attempt_at=now()+interval '1 day' WHERE status='PENDING' AND aggregate_type='NOTIFICATION_JOB' AND occurred_at>=now()-interval '5 minutes'");
    }

    @Test
    void weeklySlotAggregatesWholeWeekAndUsesCurrentPreferences() {
        var monday=LocalDate.of(2026,1,12);
        doReturn(monday.atTime(10,0).atZone(ZONE).toInstant()).when(jobClock).now();
        db.update("UPDATE core.users SET created_at=? WHERE id IN (?,?)",
                monday.minusMonths(1).atStartOfDay().atOffset(ZoneOffset.UTC),author.getId(),reader.getId());
        db.update("INSERT INTO core.user_notification_settings(user_id,weekly_report_notify) VALUES (?,false)",reader.getId());
        UUID category=db.queryForObject("SELECT id FROM core.categories WHERE kind='EXPENSE' AND is_system AND deleted_at IS NULL LIMIT 1",UUID.class);
        UUID account=cash();
        for (int i=0; i<3; i++) {
            ledger.createTransaction(author.getId(),CreateTransactionRequest.builder().accountId(account).categoryId(category)
                    .transactionType(TransactionType.EXPENSE).transactionDate(monday.minusDays(i==2?8:i+1)).currencyCode("VND")
                    .description("Synthetic weekly spending").amount(BigDecimal.valueOf(i==2?40:50)).build());
        }
        var slot=new NotificationEvent.JobSlot(NotificationEvent.Job.WEEKLY_REPORT,monday,null);
        assertThat(outbox.enqueueSlot(slot)).isTrue();
        UUID event=db.queryForObject("SELECT id FROM core.notification_outbox WHERE business_key=?",
                UUID.class,"WEEKLY_REPORT:"+monday);
        db.update("UPDATE core.notification_outbox SET next_attempt_at=now()-interval '1 hour' WHERE id=?",event);
        worker.execute(claim(event));
        assertThat(state(event)).isEqualTo("DONE");
        assertThat(db.queryForList("SELECT user_id FROM core.notifications WHERE outbox_event_id=?",UUID.class,event))
                .containsExactly(author.getId());
        assertThat(db.queryForObject("SELECT body FROM core.notifications WHERE outbox_event_id=?",String.class,event))
                .contains("100đ");
        assertThat(outbox.enqueueSlot(slot)).isFalse();
    }

    @Test
    void concurrentExpensesCrossBudgetAndRechecksDoNotRepeatLevels() throws Exception {
        UUID uid=author.getId();
        UUID category=db.queryForObject("SELECT id FROM core.categories WHERE kind='EXPENSE' AND is_system AND deleted_at IS NULL LIMIT 1",UUID.class);
        var today=LocalDate.now(ZONE);
        UUID budget=db.queryForObject("""
                INSERT INTO core.budgets(user_id,currency_code,name,start_date,end_date)
                VALUES (?,'VND','Synthetic budget',?,?) RETURNING id
                """,UUID.class,uid,today.minusDays(1),today.plusDays(2));
        db.update("INSERT INTO core.budget_items(budget_id,category_id,amount) VALUES (?,?,100)",budget,category);
        UUID a=cash(), b=cash();
        parallel(() -> spend(a,category,45),() -> spend(b,category,45));
        assertThat(noticeKeys("BUDGET:"+budget+":%")).hasSize(1).allMatch(key -> key.endsWith(":80"));
        var crossed=spend(a,category,15);
        assertThat(noticeKeys("BUDGET:"+budget+":%")).hasSize(2).anyMatch(key -> key.endsWith(":100"));
        ledger.deleteTransaction(uid,crossed,null);
        spend(a,category,15);
        assertThat(noticeKeys("BUDGET:"+budget+":%")).hasSize(2);
        assertThat(db.queryForObject("SELECT count(*) FROM core.transactions WHERE user_id=? AND deleted_at IS NULL",Long.class,uid)).isEqualTo(3L);
    }

    @Test
    void goalJumpAndConcurrentContributionsWriteOnlyExistingMilestones() throws Exception {
        UUID uid=author.getId();
        UUID jumped=goals.createGoal(uid,CreateGoalRequest.builder().name("Jump").goalType(GoalType.OTHER)
                .targetAmount(BigDecimal.valueOf(100)).currentAmount(BigDecimal.valueOf(45)).currencyCode("VND").build()).getId();
        goals.contribute(uid,jumped,ContributeRequest.builder().amount(BigDecimal.valueOf(55)).build());
        assertThat(noticeKeys("GOAL:"+jumped+":%")).containsExactlyInAnyOrder("GOAL:"+jumped+":50","GOAL:"+jumped+":100");

        UUID race=goals.createGoal(uid,CreateGoalRequest.builder().name("Race").goalType(GoalType.OTHER)
                .targetAmount(BigDecimal.valueOf(100)).currentAmount(BigDecimal.valueOf(30)).currencyCode("VND").build()).getId();
        var deposit=ContributeRequest.builder().amount(BigDecimal.valueOf(35)).build();
        parallel(() -> goals.contribute(uid,race,deposit),() -> goals.contribute(uid,race,deposit));
        assertThat(noticeKeys("GOAL:"+race+":%")).containsExactlyInAnyOrder("GOAL:"+race+":50","GOAL:"+race+":100");
        assertThat(goals.getGoalById(uid,race).getCurrentAmount()).isEqualByComparingTo("100");
    }

    @Test
    void amountChangesTriggerBudgetAndGoalWithoutResettingPreviousMilestones() {
        UUID uid=author.getId(), account=cash();
        var today=LocalDate.now(ZONE);
        UUID category=db.queryForObject("SELECT id FROM core.categories WHERE kind='EXPENSE' AND is_system AND deleted_at IS NULL LIMIT 1",UUID.class);
        UUID budget=db.queryForObject("""
                INSERT INTO core.budgets(user_id,currency_code,name,start_date,end_date,total_amount)
                VALUES (?,'VND','Synthetic budget adjustment',?,?,200) RETURNING id
                """,UUID.class,uid,today.minusDays(1),today.plusDays(2));
        UUID item=db.queryForObject("INSERT INTO core.budget_items(budget_id,category_id,amount) VALUES (?,?,200) RETURNING id",
                UUID.class,budget,category);
        spend(account,category,100);
        assertThat(noticeKeys("BUDGET:"+budget+":%")).isEmpty();
        budgets.updateBudgetItem(uid,budget,item,UpdateBudgetItemRequest.builder().amount(BigDecimal.valueOf(100)).build());
        assertThat(noticeKeys("BUDGET:"+budget+":%")).hasSize(1).allMatch(key -> key.endsWith(":100"));

        var goal=goals.createGoal(uid,CreateGoalRequest.builder().name("Target edited").goalType(GoalType.OTHER)
                .targetAmount(BigDecimal.valueOf(200)).currentAmount(BigDecimal.valueOf(60)).currencyCode("VND").build());
        goals.updateGoal(uid,goal.getId(),UpdateGoalRequest.builder().version(goal.getVersion())
                .targetAmount(BigDecimal.valueOf(100)).build());
        assertThat(noticeKeys("GOAL:"+goal.getId()+":%")).containsExactly("GOAL:"+goal.getId()+":50");
        goals.withdraw(uid,goal.getId(),WithdrawGoalRequest.builder().amount(BigDecimal.valueOf(30)).build());
        goals.contribute(uid,goal.getId(),ContributeRequest.builder().amount(BigDecimal.valueOf(70)).build());
        assertThat(noticeKeys("GOAL:"+goal.getId()+":%")).containsExactlyInAnyOrder(
                "GOAL:"+goal.getId()+":50","GOAL:"+goal.getId()+":100");
    }

    @Test
    void weeklyAllowanceTwoInstancesRecordOneLedgerEntry() throws Exception {
        UUID account=cash();
        UUID category=db.queryForObject("SELECT id FROM core.categories WHERE code='FAMILY' AND deleted_at IS NULL LIMIT 1",UUID.class);
        UUID budget=db.queryForObject("""
                INSERT INTO core.budgets(user_id,currency_code,name,start_date,end_date,total_amount)
                VALUES (?,'VND','Family allowance budget',CURRENT_DATE-1,CURRENT_DATE+2,50) RETURNING id
                """,UUID.class,author.getId());
        db.update("INSERT INTO core.budget_items(budget_id,category_id,amount) VALUES (?,?,50)",budget,category);
        UUID wallet=db.queryForObject("""
                INSERT INTO core.child_wallets(group_id,child_name,date_of_birth,privacy_level,user_id,weekly_allowance,
                    next_allowance_date,allowance_source,allowance_account_id)
                VALUES (?,'Synthetic child',date '2016-01-01','PARENT_SUPERVISED',?,100,?,'PERSONAL_ACCOUNT',?) RETURNING id
                """,UUID.class,group,reader.getId(),LocalDate.now(ZONE),account);
        parallel(() -> { allowances.processWeeklyAllowances(); return true; },
                 () -> { allowances.processWeeklyAllowances(); return true; });
        assertThat(db.queryForObject("SELECT balance FROM core.child_wallets WHERE id=?",BigDecimal.class,wallet))
                .isEqualByComparingTo("100");
        assertThat(db.queryForObject("SELECT balance FROM core.accounts WHERE id=?",BigDecimal.class,account))
                .isEqualByComparingTo("900");
        assertThat(db.queryForObject("SELECT count(*) FROM core.transactions WHERE account_id=?",Long.class,account)).isEqualTo(1L);
        assertThat(noticeKeys("BUDGET:"+budget+":%")).hasSize(1).allMatch(key -> key.endsWith(":100"));
        assertThat(db.queryForObject("SELECT count(*) FROM core.notifications WHERE user_id=? AND dedup_key LIKE ?",Long.class,
                reader.getId(),"WEEKLY_ALLOWANCE:"+wallet+":%")).isEqualTo(1L);
    }

    @Test
    void debtReminderUsesOccurrenceAndHonorsOptOut() {
        var today=LocalDate.now(ZONE);
        UUID debt=db.queryForObject("""
                INSERT INTO core.debts(user_id,debt_type,principal_amount,start_date,due_date,status)
                VALUES (?,'BORROWING',500,?,?,'ACTIVE') RETURNING id
                """,UUID.class,author.getId(),today.minusDays(1),today.plusDays(1));
        db.update("INSERT INTO core.user_notification_settings(user_id,debt_due_reminder) VALUES (?,false)",author.getId());
        debts.scanAndSendDebtReminders(today);
        assertThat(noticeKeys("DEBT:"+debt+":%")).isEmpty();
        db.update("UPDATE core.user_notification_settings SET debt_due_reminder=true WHERE user_id=?",author.getId());
        debts.scanAndSendDebtReminders(today);
        debts.scanAndSendDebtReminders(today);
        assertThat(noticeKeys("DEBT:"+debt+":%")).containsExactly("DEBT:"+debt+":"+today.plusDays(1)+":1");
    }

    private List<String> noticeKeys(String keyPattern){
        return db.queryForList("SELECT dedup_key FROM core.notifications WHERE user_id=? AND dedup_key LIKE ?",
                String.class,author.getId(),keyPattern);
    }

    private UUID cash(){
        return accounts.saveAndFlush(Account.builder().userId(author.getId()).name(UUID.randomUUID().toString())
                .accountType(AccountType.CASH).currencyCode("VND").displayOrder(0).balance(BigDecimal.valueOf(1000)).build()).getId();
    }

    private UUID spend(UUID account,UUID category,int amount){
        return ledger.createTransaction(author.getId(),CreateTransactionRequest.builder().accountId(account).categoryId(category)
                .transactionType(TransactionType.EXPENSE).transactionDate(LocalDate.now(ZONE)).currencyCode("VND")
                .description("Phase 3 synthetic spending").amount(BigDecimal.valueOf(amount)).build()).getId();
    }

    private UUID enqueue() {
        return new TransactionTemplate(transactions).execute(status -> {
            UUID expense=insertExpense();
            outbox.enqueueGroupExpense(expense,group,author.getId());
            return expense;
        });
    }

    private UUID insertExpense() {
        return db.queryForObject("""
                INSERT INTO core.group_expenses(group_id,description,amount,currency,paid_by_user_id,split_method,expense_date,created_by_user_id)
                VALUES (?,'Synthetic expense',100,'VND',?,'EQUAL',CURRENT_DATE,?) RETURNING id
                """,UUID.class,group,author.getId(),author.getId());
    }

    private UUID id(UUID expense){
        return db.query("SELECT id FROM core.notification_outbox WHERE aggregate_id=?",(rs,n)->rs.getObject(1,UUID.class),
                expense.toString()).stream().findFirst().orElse(null);
    }

    private NotificationOutbox.Claim claim(UUID event){
        return outbox.claim(UUID.randomUUID(),100,60).stream().filter(c->c.id().equals(event)).findFirst().orElseThrow();
    }

    private long inbox(UUID event){
        return db.queryForObject("SELECT count(*) FROM core.notifications WHERE outbox_event_id=?",Long.class,event);
    }

    private String state(UUID event){
        return db.queryForObject("SELECT status FROM core.notification_outbox WHERE id=?",String.class,event);
    }

    private static <T> List<T> parallel(Callable<T> a,Callable<T> b) throws Exception {
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            var first=pool.submit(()->{start.await();return a.call();});
            var second=pool.submit(()->{start.await();return b.call();});
            start.countDown();
            return List.of(first.get(15,TimeUnit.SECONDS),second.get(15,TimeUnit.SECONDS));
        }
    }
}
