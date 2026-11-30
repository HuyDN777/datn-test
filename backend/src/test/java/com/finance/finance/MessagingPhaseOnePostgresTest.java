package com.finance.finance;

import static com.finance.finance.SessionTestTokens.issue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finance.finance.common.enums.AccountType;
import com.finance.finance.common.enums.NotificationType;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.modules.account.entity.Account;
import com.finance.finance.modules.account.repository.AccountRepository;
import com.finance.finance.modules.group.service.GroupMessageService;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.schedule.dto.TransactionTemplate;
import com.finance.finance.modules.schedule.dto.request.CreateScheduleRequest;
import com.finance.finance.modules.schedule.dto.request.ExecuteOccurrenceRequest;
import com.finance.finance.modules.schedule.scheduler.FinancialScheduleScheduler;
import com.finance.finance.modules.schedule.service.RecurrenceService;
import com.finance.finance.modules.schedule.service.ScheduleService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@EnabledIfEnvironmentVariable(named = "FINORA_PHASE1_PG_PORT", matches = "[0-9]{2,5}")
class MessagingPhaseOnePostgresTest {
    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:"
                + System.getenv("FINORA_PHASE1_PG_PORT") + "/"
                + System.getenv().getOrDefault("FINORA_TEST_PG_DATABASE","finora_phase1_test"));
        registry.add("spring.datasource.username", () -> "finora_test");
        registry.add("spring.datasource.password", () -> "finora_test_local");
        registry.add("app.admin.username", () -> "phase1-admin");
        registry.add("app.admin.email", () -> "phase1-admin@example.test");
        registry.add("app.admin.password", () -> "phase1-test-only-secret");
        registry.add("app.admin.broadcast-worker-enabled", () -> false);
        registry.add("app.monitoring.telemetry-enabled", () -> false);
    }

    @Autowired WebApplicationContext web;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired AccountRepository accounts;
    @Autowired JwtTokenProvider jwt;
    @Autowired TokenService testSessions;
    @Autowired ScheduleService schedules;
    @Autowired GroupMessageService messages;
    @Autowired NotificationService notifications;
    @MockitoSpyBean RecurrenceService recurrence;
    @MockitoBean FinancialScheduleScheduler backgroundScheduler;

    MockMvc mvc;
    User author, reader, outsider;
    UUID group, otherGroup;

    @BeforeEach
    void fixture() {
        mvc = MockMvcBuilders.webAppContextSetup(web).apply(springSecurity()).build();
        author = user();
        reader = user();
        outsider = user();
        group = group(author);
        otherGroup = group(outsider);
        db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)", group, reader.getId());
    }

    @Test
    void chatRejectsUnauthorizedActionsAndReferences() throws Exception {
        mvc.perform(as(outsider, get(chat(group) + "/typing"))).andExpect(status().isNotFound());
        UUID foreign = send(outsider, otherGroup, "foreign", "hello");
        UUID own = send(author, group, "own", "hello");
        mvc.perform(as(reader, post(chat(group) + "/mark-read"), Map.of("messageIds", java.util.List.of(own, foreign))))
                .andExpect(status().isNotFound());
        assertThat(count("SELECT count(*) FROM core.group_message_reads WHERE user_id=?", reader.getId())).isZero();

        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "TEXT", "content", "reply", "replyToMessageId", foreign)))
                .andExpect(status().isNotFound());
        UUID expense = db.queryForObject("""
                INSERT INTO core.group_expenses(group_id,description,amount,currency,paid_by_user_id,split_method,expense_date,created_by_user_id)
                VALUES (?,'foreign',100,'VND',?,'EQUAL',CURRENT_DATE,?) RETURNING id
                """, UUID.class, otherGroup, outsider.getId(), outsider.getId());
        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "EXPENSE_CARD", "expenseId", expense)))
                .andExpect(status().isNotFound());
        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "SYSTEM", "content", "spoof")))
                .andExpect(status().isForbidden());
        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "TEXT", "content", "mention", "mentionedUserIds", java.util.List.of(outsider.getId()))))
                .andExpect(status().isNotFound());

        UUID readerMessage = send(reader, group, "reader", "hello");
        db.update("DELETE FROM core.group_members WHERE group_id=? AND user_id=?", group, reader.getId());
        String target = chat(group) + "/" + readerMessage;
        mvc.perform(as(reader, put(target), Map.of("content", "changed"))).andExpect(status().isNotFound());
        mvc.perform(as(reader, delete(target))).andExpect(status().isNotFound());
        mvc.perform(as(reader, post(target + "/recall"))).andExpect(status().isNotFound());
        mvc.perform(as(reader, post(target + "/react").param("reaction", "x"))).andExpect(status().isNotFound());
        db.update("UPDATE core.groups SET status='ARCHIVED' WHERE id=?", group);
        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "TEXT", "content", "new")))
                .andExpect(status().isConflict());
    }

    @Test
    void concurrentSendAndRetryReturnOneMessageAndRejectChangedPayload() throws Exception {
        var result = concurrent(() -> send(author, group, "same", "hello"), () -> send(author, group, "same", "hello"));
        UUID message = result.getFirst();
        assertThat(result).containsExactly(message, message);
        assertThat(send(author, group, "same", "hello")).isEqualTo(message);
        mvc.perform(as(author, post(chat(group)), Map.of("messageType", "TEXT", "content", "changed"))
                .header("Idempotency-Key", "same")).andExpect(status().isConflict());
        assertThat(count("SELECT count(*) FROM core.group_messages WHERE group_id=?", group)).isOne();
        assertThat(count("SELECT count(*) FROM core.group_message_reads WHERE message_id=?", message)).isOne();
    }

    @Test
    void rejectsOversizedChatPayloadWithoutAnIdempotencyHeader() throws Exception {
        mvc.perform(as(author, post(chat(group))).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"content\":\"" + "a".repeat(65_536) + "\"}"))
                .andExpect(status().isPayloadTooLarge());
        assertThat(count("SELECT count(*) FROM core.group_messages WHERE group_id=?", group)).isZero();
    }

    @Test
    void concurrentReceiptsPreserveFirstReadAndDoNotReadTheNextMessage() throws Exception {
        UUID first = send(author, group, "first", "hello");
        var work = (Callable<Boolean>) () -> {
            mvc.perform(as(reader, post(chat(group) + "/mark-read"), Map.of("messageIds", java.util.List.of(first, first))))
                    .andExpect(status().isNoContent());
            return true;
        };
        concurrent(work, () -> {
            send(author, group, "second", "arrived during mark");
            return work.call();
        });
        assertThat(count("SELECT count(*) FROM core.group_message_reads WHERE user_id=?", reader.getId())).isOne();
        var readAt = db.queryForObject("SELECT read_at::text FROM core.group_message_reads WHERE user_id=?", String.class, reader.getId());
        work.call();
        assertThat(db.queryForObject("SELECT read_at::text FROM core.group_message_reads WHERE user_id=?", String.class, reader.getId())).isEqualTo(readAt);
        assertThat(messages.getUnreadCount(group, reader.getId())).isOne();
        db.update("DELETE FROM core.group_message_reads WHERE user_id=?", author.getId());
        assertThat(messages.getUnreadCount(group, author.getId())).isZero();
    }

    @Test
    void notificationOwnerReadTimeAndPagination() throws Exception {
        var note = notifications.createNotification(author.getId(), NotificationType.SYSTEM, null, "Example", "Body", null, null);
        notifications.createNotification(author.getId(), NotificationType.SYSTEM, null, "Example 2", "Body", null, null);
        String base = "/api/v1/notifications";
        mvc.perform(as(author, get(base).param("page_size", "1").param("page", "2")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pagination.total_items").value(2))
                .andExpect(jsonPath("$.pagination.total_pages").value(2));
        mvc.perform(as(author, get(base).param("page_size", "101"))).andExpect(status().isBadRequest());
        mvc.perform(as(outsider, put(base + "/" + note.getId() + "/read"))).andExpect(status().isNotFound());
        mvc.perform(as(outsider, delete(base + "/" + note.getId()))).andExpect(status().isNotFound());
        concurrent(() -> notifications.markAsRead(author.getId(), note.getId()),
                   () -> notifications.markAsRead(author.getId(), note.getId()));
        var first = notifications.markAsRead(author.getId(), note.getId());
        assertThat(first.getReadAt()).isNotNull();
        assertThat(notifications.markAsRead(author.getId(), note.getId()).getReadAt()).isEqualTo(first.getReadAt());
    }

    @Test
    void schedulerWorkersAndManualRetryPostOnlyOnce() throws Exception {
        var f = scheduleFixture();
        concurrent(() -> { schedules.processDueSchedules(f.due()); return true; },
                   () -> { schedules.processDueSchedules(f.due()); return true; });
        var firstId = db.queryForObject("SELECT transaction_id FROM core.schedule_occurrences WHERE id=?",
                UUID.class, f.occurrence());
        assertThat(firstId).isNotNull();
        assertThat(schedules.executeOccurrence(f.id(), f.occurrence(),
                ExecuteOccurrenceRequest.builder().executeDate(f.due()).build(), author.getId()).getTransactionId())
                .isEqualTo(firstId);
        schedules.processDueSchedules(f.due());
        assertThat(count("SELECT count(*) FROM core.transactions WHERE account_id=?", f.account())).isOne();
        assertThat(balance(f)).isEqualByComparingTo("900");
    }

    @Test
    void failureAfterWritingFinancialTransactionRollsBackAndCanRetry() {
        var f = scheduleFixture();
        doThrow(new IllegalStateException("synthetic fault after transaction write")).doCallRealMethod()
                .when(recurrence).calculateNextOccurrence("FREQ=DAILY", f.due(), f.due());
        schedules.processDueSchedules(f.due());
        assertThat(count("SELECT count(*) FROM core.transactions WHERE account_id=?", f.account())).isZero();
        assertThat(balance(f)).isEqualByComparingTo("1000");
        assertThat(db.queryForObject("SELECT status FROM core.schedule_occurrences WHERE id=?", String.class, f.occurrence()))
                .isEqualTo("FAILED");
        assertThat(db.queryForObject("SELECT transaction_id FROM core.schedule_occurrences WHERE id=?", UUID.class, f.occurrence()))
                .isNull();
        schedules.processDueSchedules(f.due());
        assertThat(count("SELECT count(*) FROM core.transactions WHERE account_id=?", f.account())).isOne();
        assertThat(balance(f)).isEqualByComparingTo("900");
    }

    private ScheduleFixture scheduleFixture() {
        LocalDate due = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).minusDays(1);
        Account account = accounts.saveAndFlush(Account.builder().userId(author.getId()).name("Test cash")
                .accountType(AccountType.CASH).currencyCode("VND").displayOrder(0).balance(BigDecimal.valueOf(1000)).build());
        UUID category = db.queryForObject("SELECT id FROM core.categories WHERE kind='EXPENSE' AND is_system AND deleted_at IS NULL LIMIT 1", UUID.class);
        var row = schedules.createSchedule(CreateScheduleRequest.builder()
                .scheduleType("TRANSACTION").name("Test occurrence").startDate(due).recurrenceRule("FREQ=DAILY")
                .autoExecute(true).notificationEnabled(false)
                .transactionTemplate(TransactionTemplate.builder().transactionType("EXPENSE").accountId(account.getId())
                        .categoryId(category).amount(BigDecimal.valueOf(100)).currencyCode("VND").description("Synthetic").build())
                .build(), author.getId());
        long occurrence = db.queryForObject("SELECT id FROM core.schedule_occurrences WHERE schedule_id=?",
                Long.class, row.getId());
        db.update("UPDATE core.schedule_occurrences SET scheduled_date=? WHERE id=?", due, occurrence);
        db.update("UPDATE core.schedules SET next_occurrence_date=? WHERE id=?", due, row.getId());
        return new ScheduleFixture(row.getId(), occurrence, account.getId(), due);
    }

    private BigDecimal balance(ScheduleFixture f) {
        return db.queryForObject("SELECT balance FROM core.accounts WHERE id=?", BigDecimal.class, f.account());
    }

    private record ScheduleFixture(long id, long occurrence, UUID account, LocalDate due) {}

    private User user() {
        return users.saveAndFlush(User.builder().email(UUID.randomUUID() + "@example.test").build());
    }

    private UUID group(User owner) {
        UUID id = db.queryForObject("""
                INSERT INTO core.groups(name,group_type,owner_id,base_currency)
                VALUES ('Test group','FAMILY',?,'VND') RETURNING id
                """, UUID.class, owner.getId());
        db.update("INSERT INTO core.group_members(group_id,user_id,role) VALUES (?,?,'OWNER')", id, owner.getId());
        return id;
    }

    private static String chat(UUID id) { return "/api/v1/groups/" + id + "/messages"; }

    private UUID send(User actor, UUID groupId, String key, String content) throws Exception {
        var result = mvc.perform(as(actor, post(chat(groupId)), Map.of("messageType", "TEXT", "content", content))
                        .header("Idempotency-Key", key))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(json.readTree(result).path("id").asText());
    }

    private MockHttpServletRequestBuilder as(User user, MockHttpServletRequestBuilder request) {
        return request.header("Authorization", "Bearer " + issue(jwt, testSessions, user));
    }

    private MockHttpServletRequestBuilder as(User user, MockHttpServletRequestBuilder request, Map<String, ?> body) throws Exception {
        return as(user, request).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body));
    }

    private long count(String sql, Object... parameters) {
        return db.queryForObject(sql, Long.class, parameters);
    }

    private static <T> java.util.List<T> concurrent(Callable<T> first, Callable<T> second) throws Exception {
        try (var workers = Executors.newFixedThreadPool(2)) {
            var ready = new CountDownLatch(2);
            var start = new CountDownLatch(1);
            var a = workers.submit(() -> { ready.countDown(); start.await(); return first.call(); });
            var b = workers.submit(() -> { ready.countDown(); start.await(); return second.call(); });
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertThat(bothReady).isTrue();
            return java.util.List.of(a.get(20, TimeUnit.SECONDS), b.get(20, TimeUnit.SECONDS));
        }
    }
}
