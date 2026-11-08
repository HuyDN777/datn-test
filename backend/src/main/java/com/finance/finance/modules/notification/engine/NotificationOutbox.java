package com.finance.finance.modules.notification.engine;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.slf4j.MDC;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

@Component
@RequiredArgsConstructor
public class NotificationOutbox {
    static final int MAX_ATTEMPTS = 6;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public record Claim(UUID id, UUID token, int attempt) {}
    private record Stored(UUID id, String type, String aggregateType, String aggregateId, UUID actorId,
                          Instant occurredAt, int version, String correlationId, String key, String payload) {}

    @Transactional(propagation = Propagation.MANDATORY)
    public boolean enqueueGroupExpense(UUID expenseId, UUID groupId, UUID actorId) {
        return enqueue(NotificationEvent.Type.GROUP_EXPENSE_CREATED, "GROUP_EXPENSE", expenseId.toString(),
                actorId, "GROUP_EXPENSE:" + expenseId + ":CREATED", new NotificationEvent.GroupExpense(groupId));
    }

    @Transactional
    public boolean enqueueSlot(NotificationEvent.JobSlot slot) {
        String key = slot.job() + ":" + slot.date();
        return enqueue(NotificationEvent.Type.NOTIFICATION_JOB_DUE, "NOTIFICATION_JOB", key, null, key, slot);
    }

    private boolean enqueue(NotificationEvent.Type type, String aggregateType, String aggregateId,
                            UUID actor, String key, NotificationEvent.Payload payload) {
        UUID id = UUID.randomUUID();
        String correlation = MDC.get("correlationId");
        var event = new NotificationEvent(id, type, aggregateType, aggregateId, actor, Instant.now(),
                NotificationEvent.VERSION, correlation == null || correlation.isBlank() || correlation.length() > 100
                ? id.toString() : correlation, key, payload);
        // Immediate events use PostgreSQL's clock, the same clock used by claim().
        var scheduledAt = payload instanceof NotificationEvent.JobSlot slot
                ? slot.job().scheduledFor(slot.date()).toOffsetDateTime() : null;
        return jdbc.update("""
                INSERT INTO core.notification_outbox(id,event_type,aggregate_type,aggregate_id,actor_id,occurred_at,
                                    schema_version,correlation_id,business_key,payload,next_attempt_at)
                VALUES (?,?,?,?,?,?,?,?,?,cast(? as jsonb),greatest(CURRENT_TIMESTAMP,cast(? as timestamptz)))
                ON CONFLICT (event_type,business_key) DO NOTHING
                """, event.eventId(), event.eventType().name(), event.aggregateType(), event.aggregateId(), event.actorId(),
                event.occurredAt().atOffset(ZoneOffset.UTC), event.schemaVersion(), event.correlationId(),
                event.businessKey(), encode(event.payload()),scheduledAt) == 1;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public List<Claim> claim(UUID worker, int limit, int leaseSeconds) {
        if (limit < 1 || limit > 100 || leaseSeconds < 1) throw new IllegalArgumentException("Invalid claim bounds");
        jdbc.update("""
                WITH expired AS (
                    SELECT id FROM core.notification_outbox
                    WHERE status IN ('PENDING','PROCESSING') AND next_attempt_at <= CURRENT_TIMESTAMP AND attempt_count >= ?
                    ORDER BY next_attempt_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
                )
                UPDATE core.notification_outbox o SET status='DEAD',last_error_code='RETRY_EXHAUSTED',
                    claim_token=NULL,lease_until=NULL,claimed_by=NULL
                FROM expired WHERE o.id=expired.id
                """, MAX_ATTEMPTS);
        return jdbc.query("""
                WITH due AS (
                    SELECT id FROM core.notification_outbox
                    WHERE status IN ('PENDING','PROCESSING') AND next_attempt_at <= CURRENT_TIMESTAMP AND attempt_count < ?
                    ORDER BY next_attempt_at,id LIMIT ? FOR UPDATE SKIP LOCKED
                )
                UPDATE core.notification_outbox o SET status='PROCESSING',attempt_count=o.attempt_count+1,
                    claimed_at=CURRENT_TIMESTAMP, claimed_by=?, claim_token=gen_random_uuid(),
                    lease_until=CURRENT_TIMESTAMP + (? * interval '1 second'),
                    next_attempt_at=CURRENT_TIMESTAMP + (? * interval '1 second')
                FROM due WHERE o.id=due.id
                RETURNING o.id,o.claim_token,o.attempt_count
                """, (rs,n) -> new Claim(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getInt(3)),
                MAX_ATTEMPTS,limit,worker,leaseSeconds,leaseSeconds);
    }

    public NotificationEvent lockOwned(Claim claim) {
        var stored = jdbc.query("""
                SELECT id,event_type,aggregate_type,aggregate_id,actor_id,occurred_at,schema_version,
                       correlation_id,business_key,payload::text
                FROM core.notification_outbox
                WHERE id=? AND claim_token=? AND status='PROCESSING' AND lease_until>clock_timestamp()
                FOR UPDATE
                """, (rs,n) -> map(rs),claim.id(),claim.token()).stream().findFirst().orElse(null);
        if (stored == null) return null;
        var type = NotificationEvent.Type.valueOf(stored.type());
        if (stored.version() != NotificationEvent.VERSION) throw new IllegalArgumentException("Unsupported event version");
        Class<? extends NotificationEvent.Payload> payloadType = switch (type) {
            case GROUP_EXPENSE_CREATED -> NotificationEvent.GroupExpense.class;
            case NOTIFICATION_JOB_DUE -> NotificationEvent.JobSlot.class;
        };
        try {
            return new NotificationEvent(stored.id(),type,stored.aggregateType(),stored.aggregateId(),stored.actorId(),
                    stored.occurredAt(),stored.version(),stored.correlationId(),stored.key(),
                    json.readValue(stored.payload(),payloadType));
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("Invalid event payload");
        }
    }

    public boolean complete(Claim claim, NotificationEvent.JobSlot advance) {
        return jdbc.update("""
                UPDATE core.notification_outbox SET status=?, payload=coalesce(cast(? as jsonb),payload),
                       processed_at=CASE WHEN ? THEN clock_timestamp() ELSE NULL END,
                       attempt_count=CASE WHEN ? THEN attempt_count ELSE 0 END, next_attempt_at=clock_timestamp(),
                       claim_token=NULL,lease_until=NULL,claimed_by=NULL,last_error_code=NULL
                WHERE id=? AND claim_token=? AND status='PROCESSING' AND lease_until>clock_timestamp()
                """,advance==null?"DONE":"PENDING",advance==null?null:encode(advance),advance==null,advance==null,
                claim.id(),claim.token())==1;
    }

    public boolean fail(Claim claim, String code, long delayMillis, boolean permanent) {
        return jdbc.update("""
                UPDATE core.notification_outbox SET status=?, last_error_code=?,
                    next_attempt_at=clock_timestamp() + (? * interval '1 millisecond'),
                    claim_token=NULL,lease_until=NULL,claimed_by=NULL
                WHERE id=? AND claim_token=? AND status='PROCESSING' AND lease_until>clock_timestamp()
                """, permanent || claim.attempt()>=MAX_ATTEMPTS?"DEAD":"PENDING",code,delayMillis,claim.id(),claim.token())==1;
    }

    @Transactional
    public boolean replay(UUID id) {
        return jdbc.update("""
                UPDATE core.notification_outbox SET status='PENDING',attempt_count=0,next_attempt_at=clock_timestamp(),
                    processed_at=NULL,last_error_code=NULL
                WHERE id=? AND status='DEAD'
                """,id)==1;
    }

    @Transactional
    public int cleanupDone() {
        return jdbc.update("""
                WITH old AS (
                    SELECT id FROM core.notification_outbox WHERE status='DONE'
                       AND processed_at < CURRENT_TIMESTAMP - interval '30 days'
                    ORDER BY processed_at,id LIMIT 500 FOR UPDATE SKIP LOCKED
                )
                DELETE FROM core.notification_outbox o USING old WHERE o.id=old.id
                """);
    }

    private Stored map(ResultSet rs) throws SQLException {
        return new Stored(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4),
                rs.getObject(5,UUID.class),rs.getObject(6,OffsetDateTime.class).toInstant(),
                rs.getInt(7),rs.getString(8),rs.getString(9),rs.getString(10));
    }

    private String encode(NotificationEvent.Payload payload) {
        try {
            return json.writeValueAsString(payload);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("Invalid event payload");
        }
    }
}
