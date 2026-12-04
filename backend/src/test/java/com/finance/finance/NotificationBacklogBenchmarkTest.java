package com.finance.finance;

import com.finance.finance.modules.notification.engine.NotificationOutbox;
import com.finance.finance.modules.notification.engine.NotificationWorker;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

@TestPropertySource(properties={"app.notifications.worker-enabled=false","app.notifications.scheduler-enabled=false"})
@EnabledIfEnvironmentVariable(named="FINORA_PHASE3_BENCH",matches="true")
class NotificationBacklogBenchmarkTest extends MessagingPhaseOnePostgresTest {
    @Autowired NotificationOutbox outbox;
    @Autowired NotificationWorker worker;

    @Test
    void fourWorkersDrainGroupExpenseBacklogs() throws Exception {
        db.update("""
                WITH children AS (
                    INSERT INTO core.users(email,user_status)
                    SELECT gen_random_uuid()||'@queuebench.example.test','ACTIVE' FROM generate_series(1,4) RETURNING id
                )
                INSERT INTO core.group_members(group_id,user_id) SELECT ?,id FROM children
                """,group);
        for (int size : new int[]{100,1000,10000}) {
            String correlation=UUID.randomUUID().toString();
            db.update("""
                    WITH expenses AS (
                        INSERT INTO core.group_expenses(group_id,description,amount,currency,paid_by_user_id,
                                                        split_method,expense_date,created_by_user_id)
                        SELECT ?,'Synthetic benchmark',10,'VND',?,'EQUAL',CURRENT_DATE,?
                        FROM generate_series(1,?) RETURNING id,group_id
                    )
                    INSERT INTO core.notification_outbox(id,event_type,aggregate_type,aggregate_id,actor_id,occurred_at,
                                                         schema_version,correlation_id,business_key,payload,next_attempt_at)
                    SELECT gen_random_uuid(),'GROUP_EXPENSE_CREATED','GROUP_EXPENSE',id::text,?,now(),1,
                           ?,'GROUP_EXPENSE:'||id||':CREATED',jsonb_build_object('groupId',group_id),now()-interval '1 day'
                    FROM expenses
                    """,group,author.getId(),author.getId(),size,author.getId(),correlation);
            Set<UUID> events=Set.copyOf(db.queryForList(
                    "SELECT id FROM core.notification_outbox WHERE correlation_id=?",UUID.class,correlation));
            var remaining=new AtomicInteger(size);
            var claimTimes=new ConcurrentLinkedQueue<Double>();
            long started=System.nanoTime();
            try(var pool=Executors.newFixedThreadPool(4)){
                List<Future<?>> tasks=new ArrayList<>();
                for(int i=0;i<4;i++) tasks.add(pool.submit(()->drain(events,remaining,claimTimes)));
                for(var task:tasks) task.get(5,TimeUnit.MINUTES);
            }
            double seconds=(System.nanoTime()-started)/1e9;
            assertThat(db.queryForObject("SELECT count(*) FROM core.notification_outbox WHERE correlation_id=? AND status='DONE'",
                    Long.class,correlation)).isEqualTo(size);
            long inbox=db.queryForObject("""
                    SELECT count(*) FROM core.notifications n JOIN core.notification_outbox o ON o.id=n.outbox_event_id
                    WHERE o.correlation_id=?
                    """,Long.class,correlation);
            assertThat(inbox).isEqualTo(size*5L);
            String latencies=db.queryForObject("""
                    SELECT percentile_cont(ARRAY[0.50,0.95,0.99]) WITHIN GROUP
                    (ORDER BY extract(epoch from processed_at-created_at)*1000)::text
                    FROM core.notification_outbox WHERE correlation_id=?
                    """,String.class,correlation);
            var claims=claimTimes.stream().sorted().toList();
            System.out.printf(Locale.ROOT,"PHASE3_DRAIN events=%d recipients=5 workers=4 seconds=%.3f eps=%.2f claim_ms=[%.3f,%.3f,%.3f] enqueue_to_done_ms=%s inbox=%d%n",
                    size,seconds,size/seconds,percentile(claims,.5),percentile(claims,.95),percentile(claims,.99),latencies,inbox);
        }
    }

    private void drain(Set<UUID> events,AtomicInteger remaining,Queue<Double> timings){
        UUID workerId=UUID.randomUUID();
        while(remaining.get()>0 && !Thread.currentThread().isInterrupted()){
            long started=System.nanoTime();
            var batch=outbox.claim(workerId,20,60);
            timings.add((System.nanoTime()-started)/1e6);
            if (batch.isEmpty()) {
                Thread.yield();
                continue;
            }
            for(var claim:batch) {
                worker.execute(claim);
                if(events.contains(claim.id())) remaining.decrementAndGet();
            }
        }
    }

    private static double percentile(List<Double> samples,double fraction) {
        return samples.get((int)Math.ceil(samples.size()*fraction)-1);
    }
}
