package com.finance.finance;

import static com.finance.finance.SessionTestTokens.issue;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.LongAdder;
import com.finance.finance.common.enums.MessageType;
import com.finance.finance.modules.group.dto.request.MarkMessagesReadRequest;
import com.finance.finance.modules.group.dto.request.SendMessageRequest;
import com.finance.finance.modules.group.exception.ResourceNotFoundException;
import com.finance.finance.modules.group.service.GroupService;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named = "FINORA_PHASE2_BENCH", matches = "before|after")
@TestPropertySource(properties = {"spring.jpa.properties.hibernate.generate_statistics=true",
        "logging.level.root=WARN", "logging.level.org.springframework.jdbc.core=ERROR",
        "logging.level.org.hibernate.stat=ERROR", "logging.level.com.finance.finance=ERROR"})
class MessagingPhaseTwoBenchmarkTest extends MessagingPhaseOnePostgresTest {
    @Autowired EntityManagerFactory emf;
    @Autowired GroupService groupService;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;

    record Sample(long nanos, long sql, long bytes, int requests) {}
    record Result(byte[] bytes) {}

    @Test
    void compareApiWorkloads() throws Exception {
        boolean after = "after".equals(System.getenv("FINORA_PHASE2_BENCH"));
        String authorToken = "Bearer " + issue(jwt, testSessions, author);
        List<UUID> groups = new ArrayList<>();
        for (int n : new int[]{1000,10000,100000}) {
            UUID id = seedGroup(n);
            groups.add(id);
            String endpoint = "/api/v1/groups/" + id + "/messages" + (after ? "/history?size=50" : "?size=50");
            benchmark("chat:" + n, () -> new Sample(0,0,fetch(endpoint, authorToken).bytes().length,1));
            plan("chat-deep:" + n, """
                    select * from core.group_messages where group_id=? and deleted_at is null
                    order by created_at desc,id desc limit 50 offset ?
                    """, id, n - 100);
            if (after) {
                var point = db.queryForMap("""
                    select created_at,id from core.group_messages where group_id=?
                    order by created_at desc,id desc offset ? limit 1
                    """, id, n - 101);
                plan("chat-keyset:" + n, """
                    select * from core.group_messages where group_id=? and deleted_at is null
                    and (created_at,id) < (?,?)
                    order by created_at desc,id desc limit 50
                    """,id,point.get("created_at"),point.get("id"));
            }
            plan("unread:" + n, """
                    select count(*) from core.group_messages m where group_id=? and deleted_at is null and sender_id<>?
                    and not exists(select 1 from core.group_message_reads r where r.message_id=m.id and r.user_id=?)
                    """,id,author.getId(),author.getId());
        }
        // Independent list account with exactly 1, 5, 10 and 20 memberships.
        db.update("delete from core.group_members where user_id=?", reader.getId());
        String readerToken = "Bearer " + issue(jwt, testSessions, reader);
        List<UUID> joined = new ArrayList<>();
        for (int n : new int[]{1,5,10,20}) {
            while (joined.size() < n) {
                UUID id = seedGroup(1000);
                db.update("insert into core.group_members(group_id,user_id) values (?,?)", id, reader.getId());
                joined.add(id);
            }
            benchmark("summary:" + n, () -> {
                if (after) return new Sample(0,0,fetch("/api/v1/groups/chat-summary", readerToken).bytes().length,1);
                long bytes = fetch("/api/v1/groups?size=50", readerToken).bytes().length;
                for (UUID id : joined) bytes += fetch("/api/v1/groups/" + id + "/messages?size=50",readerToken).bytes().length;
                return new Sample(0,0,bytes,n+1);
            });
        }
        for (int n : new int[]{100,1000,10000}) {
            db.update("delete from core.notifications where user_id=?", reader.getId());
            db.update("""
                    insert into core.notifications(user_id,type,priority,title,body,is_read,created_at)
                    select ?,'SYSTEM',case when i%3=0 then 'HIGH' else 'NORMAL' end,
                           'sample '||i,repeat('n',70),i%3=1,now()-i*interval '1 second'
                    from generate_series(1,?) i
                    """,reader.getId(),n);
            benchmark("inbox:" + n, () -> new Sample(0,0,fetch(after ? "/api/v1/notifications/history?page_size=50"
                    : "/api/v1/notifications?page_size=50",readerToken).bytes().length,1));
            benchmark("badge:" + n, () -> new Sample(0,0,fetch(after ? "/api/v1/notifications/badge"
                    : "/api/v1/notifications/unread-count",readerToken).bytes().length,1));
            plan("badge:" + n, "select count(*) from core.notifications where user_id=? and deleted_at is null and is_read=false",reader.getId());
        }
        if (after) {
            db.query("""
                    select relname,pg_relation_size(oid) as bytes from pg_class
                    where relname in ('idx_group_messages_live_history','idx_notifications_live_history')
                    """,rs -> { System.out.println("PHASE2_INDEX " + rs.getString(1) + " " + rs.getLong(2)); });
        }
    }

    @Test
    void compareGroupLockWorkloads() throws Exception {
        measureWaitForHeldGroupLock();
        UUID other = seedGroup(1);
        db.update("insert into core.group_members(group_id,user_id) values (?,?)", other, reader.getId());
        var receiptTargets = db.queryForList("""
                insert into core.group_messages(group_id,sender_id,message_type,content)
                select ?,?,'TEXT','visible' from generate_series(1,16) returning id
                """,UUID.class,group,outsider.getId());
        // Each callable crosses the real service transaction boundary and PostgreSQL lock.
        lockRun("send-same", i -> send(group, i));
        lockRun("mark-same", i -> mark(group, receiptTargets.get(i), i));
        lockRun("send-mark", i -> { if (i%2==0) send(group,i); else mark(group,receiptTargets.get(i),i); });
        lockRun("send-separate", i -> send(i%2==0 ? group : other,i));

        lockRun("send-revoke", i -> {
            if (i==0) groupService.removeMember(group,reader.getId(),author.getId());
            else send(group,1);
        });
    }

    private void measureWaitForHeldGroupLock() throws Exception {
        var tx = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var held = new CountDownLatch(1);
            var released = new CountDownLatch(1);
            var requested = new CountDownLatch(1);
            var holder = pool.submit(() -> tx.executeWithoutResult(status -> {
                db.queryForObject("select id from core.groups where id=? for update", UUID.class, group);
                held.countDown();
                try {
                    if (!released.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("Timed out");
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
            }));
            if (!held.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("Group row was not locked");
            var waiter = pool.submit(() -> tx.execute(status -> {
                long start = System.nanoTime();
                requested.countDown();
                db.queryForObject("select id from core.groups where id=? for update", UUID.class, group);
                return (System.nanoTime()-start)/1e6;
            }));
            try {
                if (!requested.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("Waiter did not start");
                Thread.sleep(75);
            } finally {
                released.countDown();
            }
            holder.get(5,TimeUnit.SECONDS);
            System.out.printf(Locale.ROOT,"PHASE2_LOCK_PROBE controlledHoldMs=75 lockRoundTripMs=%.2f%n",
                    waiter.get(5,TimeUnit.SECONDS));
        }
    }

    private void send(UUID target,int i) {
        var payload = new SendMessageRequest();
        payload.setMessageType(MessageType.TEXT);
        payload.setContent("synthetic contention");
        messages.sendMessage(target,payload,i%2==0 ? author.getId() : reader.getId(), UUID.randomUUID().toString());
    }

    private void mark(UUID groupId,UUID message,int i) {
        messages.markAsRead(groupId,new MarkMessagesReadRequest(List.of(message)),
                i%2==0 ? author.getId() : reader.getId());
    }

    @FunctionalInterface interface WriteOperation { void run(int index); }

    private void lockRun(String label, WriteOperation operation) throws Exception {
        int n = label.equals("send-revoke") ? 2 : 16;
        var workers = Executors.newFixedThreadPool(4);
        var sampler = Executors.newSingleThreadScheduledExecutor();
        var completed = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        var samples = new LongAdder();
        var lockSamples = new LongAdder();
        var expectedDenials = new LongAdder();
        var unexpected = new java.util.concurrent.ConcurrentLinkedQueue<Throwable>();
        var durations = new java.util.concurrent.ConcurrentLinkedQueue<Long>();
        sampler.scheduleWithFixedDelay(() -> {
            if (started.getCount()!=0 || completed.getCount()==0) return;
            int waiting = db.queryForObject("""
                        select count(*)::int from pg_stat_activity where datname=current_database()
                        and wait_event_type='Lock' and pid<>pg_backend_pid()
                        """,Integer.class);
            samples.increment();
            lockSamples.add(waiting);
        },0,5,TimeUnit.MILLISECONDS);
        try {
            var jobs = new ArrayList<Future<?>>();
            for (int i=0;i<n;i++) {
                final int index=i;
                jobs.add(workers.submit(() -> {
                    started.await();
                    long before = System.nanoTime();
                    try {
                        operation.run(index);
                    } catch (ResourceNotFoundException ex) {
                        if ("send-revoke".equals(label)) expectedDenials.increment();
                        else unexpected.add(ex);
                    } catch (RuntimeException ex) { unexpected.add(ex); }
                    finally { durations.add(System.nanoTime()-before); }
                    return null;
                }));
            }
            long start=System.nanoTime();
            started.countDown();
            for (var job : jobs) job.get(20,TimeUnit.SECONDS);
            long[] times=durations.stream().mapToLong(Long::longValue).sorted().toArray();
            System.out.printf(Locale.ROOT,
                    "PHASE2_LOCK %s ops=%d rate=%.2f avgTxMs=%.2f p95=%.2f sampledBlocked=%d samples=%d expectedDenied=%d errors=%d%n",
                    label,n,n/((System.nanoTime()-start)/1e9),Arrays.stream(times).average().orElseThrow()/1e6,
                    percentile(times,.95),lockSamples.sum(),samples.sum(),expectedDenials.sum(),unexpected.size());
            org.assertj.core.api.Assertions.assertThat(unexpected).isEmpty();
        } finally {
            completed.countDown();
            sampler.shutdownNow();
            workers.shutdownNow();
        }
    }

    private UUID seedGroup(int size) {
        UUID id = db.queryForObject("""
                insert into core.groups(name,group_type,owner_id,base_currency)
                values ('Synthetic benchmark','FAMILY',?,'VND') returning id
                """,UUID.class,author.getId());
        db.update("insert into core.group_members(group_id,user_id,role) values (?,?,'OWNER')",id,author.getId());
        db.update("""
                insert into core.group_messages(group_id,sender_id,message_type,content,created_at)
                select ? ,?,'TEXT',repeat('x',80),now()-i*interval '1 second'
                from generate_series(1,?) i
                """, id, outsider.getId(),size);
        db.update("""
                insert into core.group_message_reads(message_id,user_id,read_at)
                select id,?,now() from core.group_messages where group_id=? and mod(extract(epoch from created_at)::bigint,3)=0
                """,author.getId(),id);
        return id;
    }

    private Result fetch(String uri,String token) throws Exception {
        return new Result(mvc.perform(get(uri).header("Authorization",token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    @FunctionalInterface interface Operation { Sample run() throws Exception; }

    private void benchmark(String tag, Operation operation) throws Exception {
        for (int i=0;i<3;i++) operation.run();
        var samples = new ArrayList<Sample>();
        var stats = emf.unwrap(SessionFactory.class).getStatistics();
        for (int i=0;i<10;i++) {
            long sql = stats.getPrepareStatementCount();
            long start = System.nanoTime();
            Sample response = operation.run();
            long nanos = System.nanoTime()-start;
            samples.add(new Sample(nanos,stats.getPrepareStatementCount()-sql,response.bytes(),response.requests()));
        }
        var times = samples.stream().mapToLong(Sample::nanos).sorted().toArray();
        System.out.printf(Locale.ROOT,"PHASE2_API %s avg=%.3f p50=%.3f p95=%.3f p99=%.3f sql=%.1f bytes=%.0f requests=%d errors=0%n",
                tag,Arrays.stream(times).average().orElseThrow()/1e6,percentile(times,.5),percentile(times,.95),percentile(times,.99),
                samples.stream().mapToLong(Sample::sql).average().orElseThrow(),
                samples.stream().mapToLong(Sample::bytes).average().orElseThrow(), samples.getFirst().requests());
    }

    private static double percentile(long[] times, double rank) {
        return times[(int)Math.ceil(times.length*rank)-1]/1e6;
    }

    private void plan(String label,String sql,Object... args) {
        db.queryForList("explain (analyze,buffers,format text) " + sql,String.class,args)
                .forEach(line -> System.out.println("PHASE2_PLAN " + label + " " + line));
    }
}
