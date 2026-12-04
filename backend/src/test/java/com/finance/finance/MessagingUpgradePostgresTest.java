package com.finance.finance;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.postgresql.PGConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@EnabledIfEnvironmentVariable(named = "FINORA_PHASE6_MIGRATION_DB", matches = "finora_phase6_[a-z0-9_]+")
class MessagingUpgradePostgresTest {
    @Test
    void upgradesPopulatedV76AndPreservesCommittedData() throws Exception {
        var source = new DriverManagerDataSource(
                "jdbc:postgresql://127.0.0.1:" + System.getenv("FINORA_PHASE4_PG_PORT") + "/"
                        + System.getenv("FINORA_PHASE6_MIGRATION_DB"), "finora_test", "finora_test_local");
        var db = new JdbcTemplate(source);
        assertThat(db.queryForObject("SELECT to_regclass('core.flyway_schema_history') IS NULL", Boolean.class))
                .as("Use a fresh isolated database for this migration test").isTrue();
        Flyway.configure().dataSource(source).defaultSchema("core").target("76").load().migrate();
        assertThat(db.queryForObject("SELECT version FROM core.flyway_schema_history ORDER BY installed_rank DESC LIMIT 1",
                String.class)).isEqualTo("76");

        UUID member = db.queryForObject("INSERT INTO core.users(email) VALUES ('legacy-phase6@example.test') RETURNING id", UUID.class);
        UUID group = db.queryForObject("INSERT INTO core.groups(name,group_type,owner_id) VALUES ('Legacy phase six','TRAVEL',?) RETURNING id",
                UUID.class, member);
        UUID message = db.queryForObject("INSERT INTO core.group_messages(group_id,sender_id,message_type,content) VALUES (?,?,'TEXT','Legacy text') RETURNING id",
                UUID.class, group, member);
        UUID notice = db.queryForObject("INSERT INTO core.notifications(user_id,type,title,body) VALUES (?,'SYSTEM','Legacy notice','Legacy body') RETURNING id",
                UUID.class, member);
        Long schedule = db.queryForObject("INSERT INTO core.schedules(user_id,name,schedule_type,start_date,recurrence_rule) VALUES (?,'Legacy reminder','REMINDER',CURRENT_DATE,'FREQ=DAILY') RETURNING id",
                Long.class, member);
        Long retained = insertOccurrence(db, schedule);
        Long duplicate = insertOccurrence(db, schedule);

        var current = Flyway.configure().dataSource(source).defaultSchema("core").load();
        assertThatThrownBy(current::migrate).isInstanceOf(FlywayException.class)
                .hasStackTraceContaining("Duplicate schedule occurrences require financial review");
        assertThat(db.queryForObject("SELECT count(*) FROM core.schedule_occurrences WHERE schedule_id=?", Long.class, schedule))
                .isEqualTo(2L);

        db.update("DELETE FROM core.schedule_occurrences WHERE id=?", duplicate);
        current.migrate();
        current.validate();
        assertThat(db.queryForList("SELECT version FROM core.flyway_schema_history WHERE version IN ('77','78','79','80') AND success ORDER BY installed_rank",
                String.class)).containsExactly("77", "78", "79", "80");
        assertThat(db.queryForObject("SELECT content FROM core.group_messages WHERE id=? AND client_message_key IS NULL",
                String.class, message)).isEqualTo("Legacy text");
        assertThat(db.queryForObject("SELECT body FROM core.notifications WHERE id=? AND dedup_key IS NULL",
                String.class, notice)).isEqualTo("Legacy body");
        assertThat(db.queryForObject("SELECT id FROM core.schedule_occurrences WHERE schedule_id=?", Long.class, schedule))
                .isEqualTo(retained);
        assertThat(db.queryForObject("SELECT count(*) FROM pg_index WHERE indisvalid AND indexrelid IN ('core.idx_group_messages_live_history'::regclass,'core.idx_notifications_live_history'::regclass)",
                Long.class)).isEqualTo(2L);

        try (var listener = source.getConnection(); var statement = listener.createStatement()) {
            statement.execute("LISTEN finora_realtime_v1");
            UUID fresh = db.queryForObject("INSERT INTO core.group_messages(group_id,sender_id,message_type,content) VALUES (?,?,'TEXT','New text') RETURNING id",
                    UUID.class, group, member);
            var signal = listener.unwrap(PGConnection.class).getNotifications(2000);
            assertThat(signal).hasSize(1);
            assertThat(signal[0].getParameter()).isEqualTo("MESSAGE_CREATED|" + group + "|" + fresh + "|");
        }
    }

    private Long insertOccurrence(JdbcTemplate db, Long schedule) {
        return db.queryForObject("INSERT INTO core.schedule_occurrences(schedule_id,scheduled_date) VALUES (?,CURRENT_DATE) RETURNING id",
                Long.class, schedule);
    }
}
