package com.finance.finance.modules.notification.engine;

import com.finance.finance.common.enums.NotificationPriority;
import com.finance.finance.common.enums.NotificationType;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
@RequiredArgsConstructor
public class NotificationInbox {
    private final JdbcTemplate jdbc;
    private final com.fasterxml.jackson.databind.ObjectMapper json;
    private final ObjectProvider<MeterRegistry> metrics;

    public record Draft(UUID userId, NotificationType type, NotificationPriority priority, String title,
                        String body, String actionUrl, String actionText, String data, String dedupKey) {}

    public static final String IGNORE_DUPLICATE = """
            ON CONFLICT (user_id,dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
            """;

    public boolean write(Draft draft, UUID eventId) {
        if (draft.dedupKey() == null || draft.dedupKey().isBlank() || draft.dedupKey().length() > 240) {
            throw new IllegalArgumentException("Invalid notification dedup key");
        }
        var registry = metrics.getIfAvailable();
        var sample = registry == null ? null : Timer.start(registry);
        try {
            int inserted = jdbc.update("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body,action_url,action_text,data,
                                                   dedup_key,outbox_event_id)
                    VALUES (?,?,?,left(?,255),?,?,?,?,?,?)
                    """ + IGNORE_DUPLICATE, draft.userId(), draft.type().name(), draft.priority().name(),
                    draft.title(), draft.body(), draft.actionUrl(), draft.actionText(), draft.data(),
                    draft.dedupKey(), eventId);
            if (registry != null && inserted == 0) registry.counter("finora.notification.duplicate").increment();
            return inserted != 0;
        } finally {
            if (sample != null) sample.stop(registry.timer("finora.notification.create"));
        }
    }

    public int writeBatch(java.util.List<Draft> drafts, UUID eventId) {
        if (drafts.isEmpty()) return 0;
        String payload;
        try {
            payload = json.writeValueAsString(drafts);
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalArgumentException("Invalid inbox batch");
        }
        var registry = metrics.getIfAvailable();
        var timing = registry == null ? null : Timer.start(registry);
        try {
            int inserted = jdbc.update("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body,action_url,action_text,data,
                                                   dedup_key,outbox_event_id)
                    SELECT item."userId",item.type,item.priority,left(item.title,255),item.body,
                           item."actionUrl",item."actionText",item.data,item."dedupKey",?
                    FROM jsonb_to_recordset(cast(? as jsonb)) AS item(
                        "userId" uuid,type text,priority text,title text,body text,
                        "actionUrl" text,"actionText" text,data text,"dedupKey" text)
                    ORDER BY item."userId"
                    """ + IGNORE_DUPLICATE,eventId,payload);
            if (registry != null && inserted < drafts.size()) registry.counter("finora.notification.duplicate")
                    .increment(drafts.size()-inserted);
            return inserted;
        } finally {
            if (timing != null) timing.stop(registry.timer("finora.notification.create.batch"));
        }
    }

    public boolean contains(UUID user, String dedupKey) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM core.notifications WHERE user_id=? AND dedup_key=?)
                """, Boolean.class, user, dedupKey));
    }
}
