package com.finance.finance.modules.realtime;

import com.finance.finance.modules.user.entity.User;
import io.micrometer.core.instrument.MeterRegistry;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.lang.management.ManagementFactory;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named="FINORA_PHASE4_BENCH",matches="true")
class RealtimeGatewayBenchmarkTest extends RealtimeGatewayPostgresTest {
    @Autowired(required=false) MeterRegistry meters;
    @Autowired HikariDataSource pool;

    record Link(User user,int room,StompTestPeer peer,double setup) {}

    @Test
    void fourRoomsAndMultipleDevicesAtGroupedLoad() throws Exception {
        for (int size : new int[]{10,50,100,200}) run(size);
    }

    @Test
    void typingBurstReconnectAndOutboxTiming() throws Exception {
        User actor=user();
        User peerUser=user();
        UUID scope=group(actor,peerUser);
        var receivers=new ArrayList<User>();
        receivers.add(peerUser);
        for (int i=0;i<8;i++) {
            var receiver=user();
            receivers.add(receiver);
            db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)",scope,receiver.getId());
        }
        try (var sender=joined(actor); var listener=joined(peerUser)) {
            String status=json.writeValueAsString(Map.of("groupId",scope,"typing",true));
            long began=System.nanoTime();
            for (int i=0;i<20;i++) sender.send("/app/chat/typing",status);
            assertThat(listener.event(json,"typing.started",scope,null,EVENT)).isNotNull();
            double typingStart=millis(listener.lastEventNanos()-began);
            assertThat(listener.event(json,"typing.started",scope,null,ABSENT)).isNull();
            assertThat(listener.event(json,"typing.stopped",scope,null,java.time.Duration.ofSeconds(8))).isNotNull();

            var inboxTimes=new ArrayList<Double>();
            var liveFrames=new ArrayList<Double>();
            for (int i=0;i<10;i++) {
                var businessCommitted=new AtomicLong();
                UUID expense=tx(businessCommitted,()->{
                    UUID id=db.queryForObject("""
                            INSERT INTO core.group_expenses(group_id,description,amount,currency,paid_by_user_id,
                                split_method,expense_date,created_by_user_id)
                            VALUES (?,'Synthetic outbox timing',100,'VND',?,'EQUAL',CURRENT_DATE,?) RETURNING id
                            """,UUID.class,scope,actor.getId(),actor.getId());
                    outbox.enqueueGroupExpense(id,scope,actor.getId());
                    return id;
                });
                UUID event=db.queryForObject("SELECT id FROM core.notification_outbox WHERE aggregate_id=?",UUID.class,expense.toString());
                var claim=outbox.claim(UUID.randomUUID(),50,60).stream().filter(job->job.id().equals(event)).findFirst().orElseThrow();
                worker.execute(claim);
                long commitReturned=System.nanoTime();
                inboxTimes.add(millis(commitReturned-businessCommitted.get()));
                UUID notification=db.queryForObject("SELECT id FROM core.notifications WHERE outbox_event_id=? AND user_id=?",
                        UUID.class,event,peerUser.getId());
                assertThat(listener.event(json,"notification.created",null,notification,EVENT)).isNotNull();
                liveFrames.add(millis(listener.lastEventNanos()-businessCommitted.get()));
            }
            System.out.printf(Locale.ROOT,"PHASE4_OUTBOX recipients=%d n=10 commit_to_inbox_ms=%s commit_to_frame_ms=%s typing_frames_in=20 typing_starts=1 typing_first_ms=%.2f%n",
                    receivers.size(),quantiles(inboxTimes),quantiles(liveFrames),typingStart);
        }

        List<StompTestPeer> first=new ArrayList<>();
        try {
            for (User receiver : receivers) first.add(joined(receiver));
            first.forEach(StompTestPeer::abort);
            await(()->sessions.size()==0);
            var samples=new ArrayList<Double>();
            try (var executor=Executors.newFixedThreadPool(receivers.size())) {
                List<Future<Double>> results=new ArrayList<>();
                for (User receiver : receivers) results.add(executor.submit(()->{
                    long before=System.nanoTime();
                    try (var socket=connected(receiver,null)) {
                        socket.subscribe(PERSONAL);
                        return millis(System.nanoTime()-before);
                    }
                }));
                for (var result : results) samples.add(result.get(10,TimeUnit.SECONDS));
            }
            await(()->sessions.size()==0);
            System.out.printf(Locale.ROOT,"PHASE4_RECONNECT size=%d setup_ms=%s%n",receivers.size(),quantiles(samples));
        } finally { first.forEach(StompTestPeer::close); }
    }

    @Test
    @EnabledIfEnvironmentVariable(named="FINORA_PHASE6_RECONNECT",matches="true")
    void reconnectsTwoHundredClientsTogether() throws Exception {
        List<User> usersForWave = users.saveAllAndFlush(IntStream.range(0, 40)
                .mapToObj(i -> User.builder().email(UUID.randomUUID() + "@phase6-reconnect.example.test").build())
                .toList());
        List<User> devices = usersForWave.stream().flatMap(user -> Collections.nCopies(5, user).stream()).toList();
        Set<StompTestPeer> open = ConcurrentHashMap.newKeySet();
        try {
            try (var initial = Executors.newFixedThreadPool(24)) {
                var initialWave = devices.stream().map(user -> initial.submit(() -> {
                    var peer = connected(user, null);
                    open.add(peer);
                    peer.subscribe(PERSONAL);
                    return peer;
                })).toList();
                for (var pending : initialWave) pending.get(15, TimeUnit.SECONDS);
            }
            await(() -> sessions.subscribed().size() == devices.size());
            sampleIdle(open);
            open.forEach(StompTestPeer::abort);
            await(() -> sessions.size() == 0);
            open.clear();

            var start = new CountDownLatch(1);
            var samples = new ArrayList<Double>();
            int failed = 0;
            try (var wave = Executors.newVirtualThreadPerTaskExecutor()) {
                List<Future<Double>> requests = devices.stream().map(user -> wave.submit(() -> {
                    start.await();
                    long beginning = System.nanoTime();
                    try {
                        var peer = connected(user, null);
                        open.add(peer);
                        peer.subscribe(PERSONAL);
                        return millis(System.nanoTime() - beginning);
                    } catch (Exception | AssertionError failure) {
                        return -1D;
                    }
                })).toList();
                start.countDown();
                for (var pending : requests) {
                    double result = pending.get(15, TimeUnit.SECONDS);
                    if (result < 0) failed++; else samples.add(result);
                }
            }
            System.out.printf(Locale.ROOT, "PHASE6_RECONNECT attempted=%d established=%d failed=%d setup_ms=%s%n",
                    devices.size(), samples.size(), failed, samples.isEmpty() ? "[]" : quantiles(samples));
            assertThat(failed).isZero();
            await(() -> sessions.subscribed().size() == devices.size());
        } finally {
            open.forEach(StompTestPeer::close);
            await(() -> sessions.size() == 0);
        }
    }

    private void sampleIdle(Set<StompTestPeer> peers) throws Exception {
        Thread.sleep(2400);
        long sentBefore = peers.stream().mapToLong(peer -> peer.transportStats().sentBytes()).sum();
        long receivedBefore = peers.stream().mapToLong(peer -> peer.transportStats().receivedBytes()).sum();
        long gcBefore = gcMillis();
        var cpu = (com.sun.management.OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean();
        long cpuBefore = cpu.getProcessCpuTime();
        long started = System.nanoTime();
        for (int elapsed = 5; elapsed <= 30; elapsed += 5) {
            long sleep = started + TimeUnit.SECONDS.toNanos(elapsed) - System.nanoTime();
            if (sleep > 0) TimeUnit.NANOSECONDS.sleep(sleep);
            peers.forEach(StompTestPeer::heartbeat);
        }
        long sent = peers.stream().mapToLong(peer -> peer.transportStats().sentBytes()).sum() - sentBefore;
        long received = peers.stream().mapToLong(peer -> peer.transportStats().receivedBytes()).sum() - receivedBefore;
        System.out.printf(Locale.ROOT,
                "PHASE6_IDLE_REAL sockets=%d elapsed_s=%.2f stomp_tx_bytes=%d stomp_rx_bytes=%d http_requests=0 cpu_ms=%.1f gc_ms=%d heap_mib=%.1f threads=%d%n",
                sessions.subscribed().size(), (System.nanoTime() - started) / 1e9, sent, received,
                (cpu.getProcessCpuTime() - cpuBefore) / 1e6, gcMillis() - gcBefore,
                ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed() / 1048576.0,
                ManagementFactory.getThreadMXBean().getThreadCount());
        assertThat(sessions.subscribed()).hasSize(peers.size());
    }

    private void run(int size) throws Exception {
        List<User> identities=users.saveAllAndFlush(IntStream.range(0,size-1)
                .mapToObj(i->User.builder().email(UUID.randomUUID()+"@ws-benchmark.example.test").build()).toList());
        List<UUID> rooms=new ArrayList<>();
        for (int i=0;i<4;i++) rooms.add(group(identities.get(i),null));
        // A second connection for the first user shares room 0.
        int[] roomOf=new int[size];
        for (int i=0;i<size-1;i++) {
            if (i>=4) db.update("INSERT INTO core.group_members(group_id,user_id) VALUES (?,?)",rooms.get(i%4),identities.get(i).getId());
            roomOf[i]=i%4;
        }
        roomOf[size-1]=0;

        Set<StompTestPeer> cleanup=ConcurrentHashMap.newKeySet();
        try (var opening=Executors.newFixedThreadPool(24)) {
            List<Future<Link>> futures=new ArrayList<>();
            for (int i=0;i<size;i++) {
                User user=identities.get(i==size-1?0:i);
                int room=roomOf[i];
                futures.add(opening.submit(()->{
                    long start=System.nanoTime();
                    StompTestPeer peer=connected(user,null);
                    cleanup.add(peer);
                    double setup=(System.nanoTime()-start)/1e6;
                    peer.subscribe(PERSONAL);
                    return new Link(user,room,peer,setup);
                }));
            }
            List<Link> links=new ArrayList<>();
            for (var f : futures) links.add(f.get(20,TimeUnit.SECONDS));
            Set<UUID> ids=new HashSet<>(identities.stream().map(User::getId).toList());
            await(()->sessions.subscribed().stream().filter(s->ids.contains(s.access().userId())).count()==size);
            Thread.sleep(2400); // Let the initial presence edges drain before measuring chat.
            long sqlBefore = sqlCalls();
            long gcBefore = gcMillis();
            var transportBefore = links.stream().map(link -> link.peer().transportStats()).toList();
            var cpu=(com.sun.management.OperatingSystemMXBean)ManagementFactory.getOperatingSystemMXBean();
            long cpuBefore=cpu.getProcessCpuTime(), start=System.nanoTime();
            var frame=new ArrayList<Double>();
            var relayToFrame=new ArrayList<Double>();
            var commitToRelay=new ArrayList<Double>();
            double drops=counter("finora.realtime.dropped");
            int unauthorized=0;
            for (int message=0;message<16;message++) {
                int roomIndex=message%4;
                UUID room=rooms.get(roomIndex);
                var commit=new AtomicLong();
                UUID id=tx(commit,()->db.queryForObject("""
                        INSERT INTO core.group_messages(group_id,sender_id,message_type,content)
                        VALUES (?,?,'TEXT','Synthetic gateway benchmark') RETURNING id
                        """,UUID.class,room,identities.get(roomIndex).getId()));
                for (Link link : links) {
                    if (link.room()!=roomIndex) continue;
                    var messageFrame=link.peer().event(json,"message.created",room,id,EVENT);
                    assertThat(messageFrame).isNotNull();
                    frame.add(millis(link.peer().lastEventNanos()-commit.get()));
                    double relayDelay = millis(java.time.Duration.between(
                            java.time.Instant.parse(messageFrame.path("occurredAt").asText()),
                            link.peer().lastEventAt()).toNanos());
                    relayToFrame.add(relayDelay);
                    commitToRelay.add(Math.max(0, frame.getLast() - relayDelay));
                }
                if (message<4) {
                    var other=links.stream().filter(link->link.room()!=roomIndex).findFirst().orElseThrow();
                    if (other.peer().event(json,"message.created",room,id,java.time.Duration.ofMillis(25))!=null) unauthorized++;
                }
            }
            double wall=(System.nanoTime()-start)/1e9;
            var notification=new ArrayList<Double>();
            var notificationRelay=new ArrayList<Double>();
            var commit=new AtomicLong();
            Map<UUID,UUID> delivered=tx(commit,()->db.query("""
                    INSERT INTO core.notifications(user_id,type,priority,title,body)
                    SELECT user_id,'SYSTEM','NORMAL','Gateway benchmark','Synthetic body'
                    FROM core.group_members WHERE group_id=? RETURNING user_id,id
                    """,rs->{
                Map<UUID,UUID> result=new HashMap<>();
                while (rs.next()) result.put(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class));
                return result;
            },rooms.getFirst()));
            for (Link link : links) {
                if (link.room()!=0) continue;
                var notice=link.peer().event(json,"notification.created",null,delivered.get(link.user().getId()),EVENT);
                assertThat(notice).isNotNull();
                notification.add(millis(link.peer().lastEventNanos()-commit.get()));
                notificationRelay.add(millis(java.time.Duration.between(
                        java.time.Instant.parse(notice.path("occurredAt").asText()),link.peer().lastEventAt()).toNanos()));
            }
            Thread.sleep(150); // Also account for duplicate frames that arrive behind the expected frame.
            long totalSent = 0, totalReceived = 0, chatFrames = 0, inboxFrames = 0;
            for (int i = 0; i < links.size(); i++) {
                var before = transportBefore.get(i);
                var after = links.get(i).peer().transportStats();
                totalSent += after.sentBytes() - before.sentBytes();
                totalReceived += after.receivedBytes() - before.receivedBytes();
                chatFrames += after.messageFrames() - before.messageFrames();
                inboxFrames += after.notificationFrames() - before.notificationFrames();
            }
            long sqlAfter = sqlCalls();
            var poolStats = pool.getHikariPoolMXBean();
            System.out.printf(Locale.ROOT,
                    "PHASE6_BENCH size=%d chat_frames=%d inbox_frames=%d stomp_tx_bytes=%d stomp_rx_bytes=%d sql_calls=%d gc_ms=%d pool_active=%d pool_total=%d pool_wait=%d commit_to_relay_est_ms=%s%n",
                    size, chatFrames, inboxFrames, totalSent, totalReceived,
                    sqlBefore < 0 || sqlAfter < 0 ? -1 : Math.max(0, sqlAfter - sqlBefore),
                    gcMillis() - gcBefore, poolStats.getActiveConnections(), poolStats.getTotalConnections(),
                    poolStats.getThreadsAwaitingConnection(), quantiles(commitToRelay));
            assertThat(chatFrames).isEqualTo(frame.size());
            assertThat(inboxFrames).isEqualTo(notification.size());
            assertThat(unauthorized).isZero();
            assertThat(sessions.subscribed().stream().filter(s->ids.contains(s.access().userId())).count()).isEqualTo(size);
            System.out.printf(Locale.ROOT,
                    "PHASE4_BENCH size=%d setup_ms=%s chat_ms=%s notification_frame_ms=%s chat_frames=%d frames_per_sec=%.2f cpu_ms=%.0f heap_mib=%.1f threads=%d queue_end=%.0f drops=%.0f unauthorized=%d%n",
                    size,quantiles(links.stream().map(Link::setup).toList()),quantiles(frame),quantiles(notification),
                    frame.size(),frame.size()/wall,(cpu.getProcessCpuTime()-cpuBefore)/1e6,
                    ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed()/1048576.0,
                    ManagementFactory.getThreadMXBean().getThreadCount(),queueDepth(),
                    counter("finora.realtime.dropped")-drops,unauthorized);
            System.out.printf(Locale.ROOT,"PHASE4_RELAY size=%d chat_ms=%s inbox_ms=%s%n",
                    size,quantiles(relayToFrame),quantiles(notificationRelay));
        } finally {
            cleanup.forEach(StompTestPeer::close);
            await(()->sessions.size()==0);
        }
    }

    private <T> T tx(AtomicLong commit,java.util.function.Supplier<T> write) {
        return new TransactionTemplate(transactions).execute(status->{
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { commit.set(System.nanoTime()); }
            });
            return write.get();
        });
    }

    private long sqlCalls() {
        Boolean installed = db.queryForObject("SELECT to_regclass('public.pg_stat_statements') IS NOT NULL", Boolean.class);
        if (!Boolean.TRUE.equals(installed)) return -1;
        Long calls = db.queryForObject("""
                SELECT coalesce(sum(calls), 0)::bigint FROM public.pg_stat_statements
                WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
                  AND query NOT LIKE '%pg_stat_statements%'
                """,Long.class);
        return calls == null ? -1 : calls;
    }

    private static long gcMillis() {
        return ManagementFactory.getGarbageCollectorMXBeans().stream()
                .mapToLong(collector -> Math.max(0, collector.getCollectionTime())).sum();
    }

    private double counter(String name) {
        return meters==null?0:meters.find(name).counters().stream().mapToDouble(c->c.count()).sum();
    }

    private double queueDepth() {
        return meters==null?0:meters.find("finora.realtime.queue").gauges().stream().mapToDouble(g->g.value()).sum();
    }

    private static String quantiles(List<Double> values) {
        var sorted=values.stream().sorted().toList();
        return String.format(Locale.ROOT,"[%.2f,%.2f,%.2f]",percentile(sorted,.50),percentile(sorted,.95),percentile(sorted,.99));
    }
    private static double percentile(List<Double> values,double q) {
        return values.get((int)Math.ceil(q*values.size())-1);
    }
    private static double millis(long nanos) { return Math.max(0,nanos)/1e6; }
}
