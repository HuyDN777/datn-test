package com.finance.finance.modules.notification.scheduler;

import com.finance.finance.modules.notification.engine.NotificationEvent;
import com.finance.finance.modules.notification.engine.NotificationOutbox;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.*;
import java.time.temporal.TemporalAdjusters;

@Component
@RequiredArgsConstructor
public class DailyNotificationScheduler {
    private static final String VIETNAM = NotificationEvent.BUSINESS_ZONE;
    private static final ZoneId ZONE = ZoneId.of(VIETNAM);
    private final NotificationOutbox outbox;
    private final ObjectProvider<MeterRegistry> metrics;

    @Value("${app.notifications.scheduler-enabled:true}")
    private boolean enabled = true;

    @Scheduled(cron = "0 0 20 * * ?", zone = VIETNAM)
    public void checkAndSendDailyExpenseReminder() { enqueueToday(NotificationEvent.Job.DAILY_EXPENSE); }

    @Scheduled(cron = "0 0 8 ? * MON", zone = VIETNAM)
    public void sendWeeklyFinancialReportNotifications() { enqueueToday(NotificationEvent.Job.WEEKLY_REPORT); }

    @Scheduled(cron = "0 0 8 1 * ?", zone = VIETNAM)
    public void sendMonthlyBudgetReminder() { enqueueToday(NotificationEvent.Job.MONTHLY_BUDGET); }

    @Scheduled(cron = "0 0 9 * * ?", zone = VIETNAM)
    public void sendVipExpiryReminders() { enqueueToday(NotificationEvent.Job.VIP_EXPIRY); }

    @Scheduled(fixedDelayString = "${app.notifications.catch-up-delay-ms:60000}")
    public void catchUp() {
        if (enabled) catchUpAt(ZonedDateTime.now(ZONE));
    }

    public void catchUpAt(ZonedDateTime time) {
        var now = time.withZoneSameInstant(ZONE);
        for (var job : NotificationEvent.Job.values()) {
            ZonedDateTime slot = latestDueSlot(job, now);
            var age = Duration.between(slot, now);
            if (age.isNegative() || age.compareTo(job.grace())>=0) continue;
            if (enqueue(job,slot.toLocalDate()) && age.compareTo(Duration.ofMinutes(1))>=0) {
                var registry = metrics.getIfAvailable();
                if (registry != null) registry.counter("finora.notification.scheduler.catchup", "job",job.name()).increment();
            }
        }
    }

    static ZonedDateTime latestDueSlot(NotificationEvent.Job job,ZonedDateTime now) {
        LocalDate date = now.toLocalDate();
        return switch (job) {
            case DAILY_EXPENSE -> dueAt(now,job.scheduledFor(date),Period.ofDays(1));
            case VIP_EXPIRY -> dueAt(now,job.scheduledFor(date),Period.ofDays(1));
            case WEEKLY_REPORT -> dueAt(now,job.scheduledFor(date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))),Period.ofWeeks(1));
            case MONTHLY_BUDGET -> dueAt(now,job.scheduledFor(date.withDayOfMonth(1)),Period.ofMonths(1));
        };
    }

    private static ZonedDateTime dueAt(ZonedDateTime now,ZonedDateTime slot,Period step) {
        return slot.isAfter(now) ? slot.minus(step) : slot;
    }

    private void enqueueToday(NotificationEvent.Job job) {
        if (enabled) enqueue(job, LocalDate.now(ZONE));
    }

    private boolean enqueue(NotificationEvent.Job job,LocalDate date) {
        var registry = metrics.getIfAvailable();
        var sample = registry == null ? null : Timer.start(registry);
        try {
            return outbox.enqueueSlot(new NotificationEvent.JobSlot(job,date,null));
        } finally {
            if (sample != null) sample.stop(registry.timer("finora.notification.scheduler.enqueue","job",job.name()));
        }
    }
}
