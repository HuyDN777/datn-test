package com.finance.finance.modules.notification.engine;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;

@Slf4j
@Component
@RequiredArgsConstructor
public class NotificationConsumer {
    private final NotificationOutbox outbox;
    private final GroupExpenseDelivery expenses;
    private final ScheduledNotificationBatch jobs;
    private final ObjectProvider<MeterRegistry> metrics;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean process(NotificationOutbox.Claim claim) {
        NotificationEvent event = outbox.lockOwned(claim);
        if (event == null) return false;
        var registry = metrics.getIfAvailable();
        var sample = registry == null ? null : Timer.start(registry);
        try {
            NotificationEvent.JobSlot advance = switch (event.payload()) {
                case NotificationEvent.GroupExpense expense -> {
                    expenses.deliver(event, expense);
                    yield null;
                }
                case NotificationEvent.JobSlot slot -> jobs.deliver(event, slot);
            };
            if (!outbox.complete(claim, advance)) throw new LeaseLostException();
            if (registry != null) registry.timer("finora.outbox.age.on.process", "type",event.eventType().name())
                    .record(Duration.between(event.occurredAt(), Instant.now()));
            log.debug("notification_event_processed event_id={} type={} correlation_id={} final_batch={}",
                    event.eventId(),event.eventType(),event.correlationId(),advance==null);
            return true;
        } finally {
            if (sample != null) {
                sample.stop(registry.timer("finora.outbox.process","type",event.eventType().name()));
                if (event.payload() instanceof NotificationEvent.JobSlot slot) {
                    sample.stop(registry.timer("finora.notification.scheduler.batch","job",slot.job().name()));
                }
            }
        }
    }

    public static final class LeaseLostException extends RuntimeException {}
}
