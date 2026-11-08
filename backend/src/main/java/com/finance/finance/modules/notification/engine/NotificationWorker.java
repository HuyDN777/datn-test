package com.finance.finance.modules.notification.engine;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

@Slf4j
@Component
public class NotificationWorker {
    private final UUID id = UUID.randomUUID();
    private final NotificationOutbox outbox;
    private final NotificationConsumer consumer;
    private final ObjectProvider<MeterRegistry> metrics;
    private final JdbcTemplate jdbc;
    private final boolean enabled;

    public NotificationWorker(NotificationOutbox outbox, NotificationConsumer consumer,
                              ObjectProvider<MeterRegistry> metrics, JdbcTemplate jdbc,
                              @Value("${app.notifications.worker-enabled:true}") boolean enabled) {
        this.outbox=outbox;
        this.consumer=consumer;
        this.metrics=metrics;
        this.jdbc=jdbc;
        this.enabled=enabled;
    }

    @Scheduled(fixedDelayString = "${app.notifications.worker-delay-ms:1000}")
    public void tick() {
        if (enabled) drainBatch();
    }

    public int drainBatch() {
        var registry = metrics.getIfAvailable();
        var sample = registry == null ? null : Timer.start(registry);
        List<NotificationOutbox.Claim> batch;
        try {
            batch = outbox.claim(id,20,60);
        } finally {
            if (sample != null) sample.stop(registry.timer("finora.outbox.claim"));
        }
        for (var claim : batch) {
            if (registry != null && claim.attempt()>1) registry.counter("finora.outbox.retry").increment();
            execute(claim);
        }
        return batch.size();
    }

    public void execute(NotificationOutbox.Claim claim) {
        try {
            consumer.process(claim);
        } catch (NotificationConsumer.LeaseLostException ignored) {
            // A different worker can acquire the expired lease.
        } catch (RuntimeException failure) {
            boolean permanent = failure instanceof IllegalArgumentException;
            String code = permanent ? "INVALID_EVENT" : "PROCESSING_FAILED";
            long base = Math.min(300_000L, 5_000L << Math.min(6, claim.attempt()-1));
            long delay = Math.min(300_000L, (long)(base * ThreadLocalRandom.current().nextDouble(0.8,1.2)));
            if (outbox.fail(claim,code,delay,permanent)) {
                var registry = metrics.getIfAvailable();
                if (registry != null) registry.counter("finora.outbox.failure", "code",code).increment();
                log.warn("notification_event_failed event_id={} attempt={} code={}", claim.id(),claim.attempt(),code);
            }
        }
    }

    @Scheduled(cron = "0 15 3 * * *", zone = "Asia/Ho_Chi_Minh")
    public void retain() {
        if (!enabled) return;
        for (int batch=0; batch<20; batch++) {
            if (outbox.cleanupDone()<500) break;
        }
    }

    @PostConstruct
    void gauges() {
        var registry = metrics.getIfAvailable();
        if (registry == null) return;
        for (String status : List.of("PENDING","PROCESSING","DEAD")) {
            registry.gauge("finora.outbox.rows", List.of(io.micrometer.core.instrument.Tag.of("state",status)),
                    this, worker -> worker.measure("SELECT count(*) FROM core.notification_outbox WHERE status=?",status));
        }
        registry.gauge("finora.outbox.oldest.pending.seconds",this, worker -> worker.measure("""
                SELECT coalesce(extract(epoch from clock_timestamp()-min(created_at)),0)
                FROM core.notification_outbox WHERE status='PENDING'
                """));
    }

    private double measure(String sql,Object... args) {
        try {
            Number value=jdbc.queryForObject(sql,Number.class,args);
            return value==null?0:value.doubleValue();
        } catch (org.springframework.dao.DataAccessException ignored) {
            return Double.NaN;
        }
    }
}
