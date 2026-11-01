package com.finance.finance.modules.realtime;

import com.finance.finance.modules.notification.engine.PublicChangeEvent.Type;
import jakarta.annotation.PreDestroy;
import jakarta.annotation.PostConstruct;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.postgresql.PGConnection;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.util.*;

@Component
@ConditionalOnProperty(name = "app.realtime.enabled", havingValue = "true")
final class RealtimeCommitRelay {
    private static final int BATCH=100;
    private final DataSource dataSource;
    private final RealtimeDispatcher dispatcher;
    private final JdbcTemplate jdbc;
    private final ObjectProvider<MeterRegistry> meters;
    private volatile boolean running;
    private volatile boolean listening;
    private Thread worker;

    RealtimeCommitRelay(DataSource dataSource,RealtimeDispatcher dispatcher,
                        JdbcTemplate jdbc,ObjectProvider<MeterRegistry> meters) {
        this.dataSource=dataSource;
        this.dispatcher=dispatcher;
        this.jdbc=jdbc;
        this.meters=meters;
    }

    @PostConstruct void gauges() {
        var registry=meters.getIfAvailable();
        if (registry!=null) registry.gauge("finora.realtime.postgres.queue.utilization",this,RealtimeCommitRelay::queueUtilization);
    }

    private double queueUtilization() {
        try {
            Double value=jdbc.queryForObject("SELECT pg_notification_queue_usage()",Double.class);
            return value==null?Double.NaN:value;
        } catch (RuntimeException failure) { return Double.NaN; }
    }

    boolean listening() { return listening; }

    @EventListener(ApplicationReadyEvent.class)
    synchronized void start() {
        if (running) return;
        running=true;
        worker=Thread.ofPlatform().daemon().name("realtime-postgres-listen").start(this::run);
    }

    private void run() {
        while (running && !Thread.currentThread().isInterrupted()) {
            try (var connection=dataSource.getConnection();
                 var statement=connection.createStatement()) {
                connection.setAutoCommit(true);
                statement.execute("LISTEN finora_realtime_v1");
                try {
                    listening=true;
                    var pg=connection.unwrap(PGConnection.class);
                    while (running) {
                        var notifications=pg.getNotifications(500);
                        if (notifications==null) continue;
                        List<RealtimeDispatcher.Signal> batch=new ArrayList<>(BATCH);
                        for (var notice : notifications) {
                            var signal=decode(notice.getParameter());
                            if (signal!=null) batch.add(signal);
                            if (batch.size()==BATCH) {
                                dispatcher.accept(batch);
                                batch=new ArrayList<>(BATCH);
                            }
                        }
                        if (!batch.isEmpty()) dispatcher.accept(batch);
                    }
                } finally {
                    listening=false;
                    statement.execute("UNLISTEN finora_realtime_v1");
                }
            } catch (SQLException | RuntimeException ex) {
                if (!running) break;
                dispatcher.count("finora.realtime.relay.errors","connection",1);
                try { Thread.sleep(1000); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            }
        }
    }

    private RealtimeDispatcher.Signal decode(String payload) {
        try {
            if (payload==null || payload.length()>180) throw new IllegalArgumentException();
            var fields=payload.split("\\|",-1);
            if (fields.length!=4) throw new IllegalArgumentException();
            Type type=Type.valueOf(fields[0]);
            UUID scope=UUID.fromString(fields[1]);
            UUID resource=fields[2].isEmpty()?null:UUID.fromString(fields[2]);
            UUID target=fields[3].isEmpty()?null:UUID.fromString(fields[3]);
            return switch (type) {
                case MESSAGE_CREATED, MESSAGE_UPDATED, MESSAGE_DELETED, MESSAGE_RECALLED, REACTION_UPDATED,
                     CHAT_READ_UPDATED, GROUP_MEMBERSHIP_UPDATED, GROUP_ACCESS_REVOKED,
                     NOTIFICATION_CREATED, NOTIFICATION_READ_UPDATED, NOTIFICATION_DELETED,
                     NOTIFICATION_BULK_UPDATED -> RealtimeDispatcher.Signal.of(type,scope,resource,target,null);
                default -> throw new IllegalArgumentException();
            };
        } catch (IllegalArgumentException ex) {
            dispatcher.count("finora.realtime.dropped","malformed_signal",1);
            return null;
        }
    }

    @PreDestroy
    synchronized void stop() {
        running=false;
        if (worker!=null) {
            worker.interrupt();
            try { worker.join(1500); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
        }
    }
}
