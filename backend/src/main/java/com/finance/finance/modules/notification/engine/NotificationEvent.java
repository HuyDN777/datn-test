package com.finance.finance.modules.notification.engine;

import java.time.Instant;
import java.time.LocalDate;
import java.time.Duration;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Objects;
import java.util.UUID;

public record NotificationEvent(UUID eventId, Type eventType, String aggregateType, String aggregateId,
                                UUID actorId, Instant occurredAt, int schemaVersion, String correlationId,
                                String businessKey, Payload payload) {
    public static final int VERSION = 1;

    public enum Type { GROUP_EXPENSE_CREATED, NOTIFICATION_JOB_DUE }
    public static final String BUSINESS_ZONE = "Asia/Ho_Chi_Minh";
    public enum Job {
        DAILY_EXPENSE(20,12), WEEKLY_REPORT(8,48), MONTHLY_BUDGET(8,48), VIP_EXPIRY(9,12);

        private final int hour;
        private final Duration grace;

        Job(int hour, int graceHours) {
            this.hour = hour;
            this.grace = Duration.ofHours(graceHours);
        }

        public ZonedDateTime scheduledFor(LocalDate date) {
            return date.atTime(hour,0).atZone(ZoneId.of(BUSINESS_ZONE));
        }

        public Duration grace() { return grace; }
    }
    public sealed interface Payload permits GroupExpense, JobSlot {}
    public record GroupExpense(UUID groupId) implements Payload {
        public GroupExpense { Objects.requireNonNull(groupId); }
    }
    public record JobSlot(Job job, LocalDate date, UUID afterUserId) implements Payload {
        public JobSlot { Objects.requireNonNull(job); Objects.requireNonNull(date); }
    }

    public NotificationEvent {
        Objects.requireNonNull(eventId);
        Objects.requireNonNull(eventType);
        Objects.requireNonNull(occurredAt);
        requireText(aggregateType, 40);
        requireText(aggregateId, 100);
        requireText(correlationId, 100);
        requireText(businessKey, 240);
        if (schemaVersion != VERSION) throw new IllegalArgumentException("Unsupported notification event schema");
        if (eventType == Type.GROUP_EXPENSE_CREATED && (!(payload instanceof GroupExpense) || actorId == null
                || !"GROUP_EXPENSE".equals(aggregateType))) {
            throw new IllegalArgumentException("Invalid group expense event");
        }
        if (eventType == Type.NOTIFICATION_JOB_DUE && (!(payload instanceof JobSlot)
                || !"NOTIFICATION_JOB".equals(aggregateType))) {
            throw new IllegalArgumentException("Invalid notification job event");
        }
    }

    private static void requireText(String value, int max) {
        if (value == null || value.isBlank() || value.length() > max) {
            throw new IllegalArgumentException("Invalid notification event field");
        }
    }
}
