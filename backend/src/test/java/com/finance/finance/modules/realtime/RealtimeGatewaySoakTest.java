package com.finance.finance.modules.realtime;

import com.finance.finance.modules.auth.service.TokenService.IssuedRefreshToken;

import com.finance.finance.modules.user.entity.User;
import com.zaxxer.hikari.HikariDataSource;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.lang.management.ManagementFactory;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "FINORA_PHASE6_SOAK", matches = "true")
class RealtimeGatewaySoakTest extends RealtimeGatewayPostgresTest {
    private static final int SOCKETS = 50;
    private static final int ROOM_COUNT = 4;
    private static final int INTERVAL_SECONDS = 5;
    private static final int DURATION_SECONDS = 1800;

    @Autowired HikariDataSource pool;
    @Autowired MeterRegistry metrics;

    private record Link(User member, UUID room, IssuedRefreshToken refresh, StompTestPeer peer) {}
    private record Change(UUID id, long committed) {}

    @Test
    void holdsRealSocketsForThirtyMinutes() throws Exception {
        var owners = new ArrayList<User>();
        var rooms = new ArrayList<UUID>();
        var links = new ArrayList<Link>();
        for (int index = 0; index < ROOM_COUNT; index++) {
            User owner = user();
            owners.add(owner);
            rooms.add(group(owner, null));
        }

        var delivered = new ArrayList<Double>();
        var window = new ArrayList<Double>();
        long previousCpu = cpuTime();
        double baselineDrops = dropped();
        int missed = 0;
        int httpRequests = 0;
        try {
            for (int index = 0; index < SOCKETS; index++) {
                boolean secondDevice = index == SOCKETS - 1;
                UUID room = rooms.get(index % ROOM_COUNT);
                User member = secondDevice ? links.get(1).member() : user();
                if (!secondDevice) {
                    db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)", room, member.getId());
                }
                var refresh = testSessions.createRefreshToken(member, null, null);
                links.add(new Link(member, room, refresh, joined(member, jwt.generateAccessToken(member, refresh.sessionId()))));
            }
            await(() -> sessions.subscribed().size() == SOCKETS);
            long start = System.nanoTime();
            sample(0, 0, 0, window, previousCpu);
            for (int elapsed = INTERVAL_SECONDS; elapsed <= DURATION_SECONDS; elapsed += INTERVAL_SECONDS) {
                long sleepNanos = start + TimeUnit.SECONDS.toNanos(elapsed) - System.nanoTime();
                if (sleepNanos > 0) TimeUnit.NANOSECONDS.sleep(sleepNanos);
                for (Link link : links) link.peer().heartbeat();
                // Reconnect with a rotated credential before the real access-token TTL.
                if (elapsed % 600 == 0 && elapsed < DURATION_SECONDS) {
                    for (int i = 0; i < links.size(); i++) {
                        Link link = links.get(i);
                        var refresh = testSessions.rotateRefreshToken(link.refresh().value());
                        link.peer().close();
                        var peer = joined(link.member(), jwt.generateAccessToken(link.member(), refresh.sessionId()));
                        links.set(i, new Link(link.member(), link.room(), refresh, peer));
                    }
                    await(() -> sessions.subscribed().size() == SOCKETS);
                }
                for (int index = 0; index < rooms.size(); index++) {
                    UUID room = rooms.get(index);
                    Change change = message(room, owners.get(index).getId());
                    for (Link link : links) {
                        if (!link.room().equals(room)) continue;
                        var arrived = link.peer().event(json, "message.created", room, change.id(), Duration.ofSeconds(3));
                        if (arrived == null) {
                            missed++;
                        } else {
                            double delay = Math.max(0, link.peer().lastEventNanos() - change.committed()) / 1e6;
                            delivered.add(delay);
                            window.add(delay);
                        }
                    }
                }

                if (elapsed % 30 == 0) {
                    Link first = links.getFirst();
                    Link sameUser = links.get(1);
                    UUID notification = db.queryForObject(
                            "INSERT INTO core.notifications(user_id,type,title,body) VALUES (?,'SYSTEM','Synthetic soak','Synthetic notification') RETURNING id",
                            UUID.class, sameUser.member().getId());
                    for (Link link : List.of(sameUser, links.getLast())) {
                        assertThat(link.peer().event(json, "notification.created", null, notification, EVENT)).isNotNull();
                    }
                    verifyRest(first, "/groups/" + first.room() + "/messages/history");
                    verifyRest(sameUser, "/notifications/badge");
                    httpRequests += 2;
                    sample(elapsed, delivered.size(), missed, window, previousCpu);
                    previousCpu = cpuTime();
                    window.clear();
                    assertThat(sessions.subscribed()).hasSize(SOCKETS);
                }
            }

            System.out.printf(Locale.ROOT,
                    "PHASE6_SOAK_TOTAL duration_s=%d sockets=%d delivered=%d missed=%d heartbeat_sent=%d notification_frames=%d http=%d latency_ms=%s drops=%.0f%n",
                    DURATION_SECONDS, SOCKETS, delivered.size(), missed, SOCKETS * DURATION_SECONDS / INTERVAL_SECONDS,
                    2 * DURATION_SECONDS / 30, httpRequests, quantiles(delivered), dropped() - baselineDrops);
            assertThat(missed).isZero();
            assertThat(delivered).hasSize(SOCKETS * DURATION_SECONDS / INTERVAL_SECONDS);
        } finally {
            for (Link link : links) link.peer().close();
            await(() -> sessions.size() == 0);
            System.out.printf("PHASE6_SOAK_CLEANUP sessions=%d pool_active=%d%n",
                    sessions.size(), pool.getHikariPoolMXBean().getActiveConnections());
        }
    }

    private Change message(UUID room, UUID owner) {
        var committed = new AtomicLong();
        UUID id = new TransactionTemplate(transactions).execute(status -> {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { committed.set(System.nanoTime()); }
            });
            return db.queryForObject("INSERT INTO core.group_messages(group_id,sender_id,message_type,content) VALUES (?,?,'TEXT','Synthetic soak') RETURNING id",
                    UUID.class, room, owner);
        });
        return new Change(id, committed.get());
    }

    private void verifyRest(Link link, String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1" + path))
                .timeout(EVENT).header("Authorization", "Bearer " + jwt.generateAccessToken(link.member(), link.refresh().sessionId())).GET().build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        if (path.endsWith("/badge")) {
            long actual = json.readTree(response.body()).path("data").path("unread_count").asLong(-1);
            Long expected = db.queryForObject(
                    "SELECT count(*) FROM core.notifications WHERE user_id=? AND deleted_at IS NULL AND NOT is_read",
                    Long.class, link.member().getId());
            assertThat(actual).isEqualTo(expected);
        }
    }

    private void sample(int elapsed, int frames, int missed, List<Double> latency, long previousCpu) {
        var memory = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
        var hikari = pool.getHikariPoolMXBean();
        long gcMillis = ManagementFactory.getGarbageCollectorMXBeans().stream()
                .mapToLong(collector -> Math.max(0, collector.getCollectionTime())).sum();
        Double pgNotify = db.queryForObject("SELECT pg_notification_queue_usage()", Double.class);
        Long backlog = db.queryForObject(
                "SELECT count(*) FROM core.notification_outbox WHERE status IN ('PENDING','PROCESSING','RETRY')", Long.class);
        double queue = metrics.find("finora.realtime.queue").gauges().stream().mapToDouble(g -> g.value()).sum();
        System.out.printf(Locale.ROOT,
                "PHASE6_SOAK s=%d sockets=%d frames=%d missed=%d heap_mib=%.1f gc_ms_total=%d cpu_ms=%.1f threads=%d pool_active=%d pool_total=%d pool_wait=%d pg_notify=%.10f backlog=%d queue=%.0f dropped=%.0f latency_ms=%s%n",
                elapsed, sessions.size(), frames, missed, memory.getUsed() / 1048576.0, gcMillis,
                (cpuTime() - previousCpu) / 1e6, ManagementFactory.getThreadMXBean().getThreadCount(),
                hikari.getActiveConnections(), hikari.getTotalConnections(), hikari.getThreadsAwaitingConnection(),
                pgNotify, backlog, queue, dropped(), quantiles(latency));
    }

    private double dropped() {
        return metrics.find("finora.realtime.dropped").counters().stream().mapToDouble(c -> c.count()).sum();
    }

    private static long cpuTime() {
        return ((com.sun.management.OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean()).getProcessCpuTime();
    }

    private static String quantiles(List<Double> values) {
        if (values.isEmpty()) return "[]";
        var ordered = values.stream().sorted().toList();
        return String.format(Locale.ROOT, "[%.2f,%.2f,%.2f]", percentile(ordered, .50),
                percentile(ordered, .95), percentile(ordered, .99));
    }

    private static double percentile(List<Double> ordered, double fraction) {
        return ordered.get((int) Math.ceil(ordered.size() * fraction) - 1);
    }
}
