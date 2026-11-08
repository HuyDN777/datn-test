package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.finance.finance.common.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;

@Service
@RequiredArgsConstructor
class GatewayLoadTests {
    private final JdbcTemplate sql;
    private final GatewayManagement management;
    private final GatewayClient client;
    private final ObjectMapper mapper;
    private final ExecutorService runner = Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().factory());
    private final ExecutorService calls = Executors.newVirtualThreadPerTaskExecutor();

    record Spec(String mode, String service, int concurrency, int requests, int durationSeconds, int maxRequests, int maxTokens) {}
    record Probe(boolean ok, long latencyMs, int status, Double providerMs, Double queueMs, String alias,
                 String failure, long tokens) {}
    record Job(UUID id, UUID actorId, String mode, String service, String status, JsonNode config, int processed,
               JsonNode result, String reason, boolean cancelRequested,
               java.time.Instant createdAt, java.time.Instant startedAt, java.time.Instant finishedAt) {}

    static void validate(Spec spec) {
        if (spec == null || !Set.of("MOCK","LIVE").contains(Objects.toString(spec.mode,""))
                || !Set.of("FINAI","OCR_GEMINI_FALLBACK","LOAD_TEST").contains(Objects.toString(spec.service,""))
                || spec.requests<1 || spec.requests>1000 || spec.maxRequests<spec.requests || spec.maxRequests>1000
                || spec.concurrency<1 || spec.concurrency>100 || spec.concurrency>spec.requests
                || spec.durationSeconds<1 || spec.durationSeconds>120 || spec.maxTokens<0 || spec.maxTokens>100000
                || ("LIVE".equals(spec.mode) && (spec.requests>5 || spec.maxRequests>5 || spec.concurrency!=1
                        || spec.durationSeconds>45 || spec.maxTokens<spec.requests*96 || spec.maxTokens>480
                        || "OCR_GEMINI_FALLBACK".equals(spec.service)))) {
            throw GatewayClient.error("INVALID_GATEWAY_LOAD_TEST",HttpStatus.UNPROCESSABLE_ENTITY);
        }
    }

    @Transactional
    public UUID create(UUID actor, Spec spec) {
        validate(spec);
        if ("LIVE".equals(spec.mode) && !client.snapshot().path("runtime").path("liveLoadTestEnabled").asBoolean())
            throw GatewayClient.error("LIVE_LOAD_TEST_QUOTA_UNVERIFIED",HttpStatus.CONFLICT);
        UUID id = UUID.randomUUID();
        int inserted = sql.update("""
                INSERT INTO ops.ai_gateway_load_tests(id,actor_id,mode,service,status,config)
                VALUES(?,?,?,?,'QUEUED',cast(? as jsonb)) ON CONFLICT DO NOTHING
                """,id,actor,spec.mode,spec.service,mapper.valueToTree(spec).toString());
        if (inserted == 0) throw GatewayClient.error("GATEWAY_LOAD_TEST_ACTIVE",HttpStatus.CONFLICT);
        management.auditChange(actor,"AI_GATEWAY_LOAD_TEST_CREATED",Map.of(),Map.of(
                "id",id.toString(),"mode",spec.mode,"count",spec.requests,"status","QUEUED"));
        return id;
    }

    @Scheduled(fixedDelay = 2500, initialDelay = 5000)
    public void claim() {
        sql.update("""
                UPDATE ops.ai_gateway_load_tests SET status='FAILED', reason='WORKER_LOST', finished_at=now()
                WHERE status='RUNNING' AND started_at<now()-interval '5 minutes'
                """);
        var pending = sql.query("""
                UPDATE ops.ai_gateway_load_tests SET status='RUNNING',started_at=now()
                WHERE id=(SELECT id FROM ops.ai_gateway_load_tests WHERE status='QUEUED'
                    ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
                RETURNING id,config::text
                """, (rs,i) -> Map.entry(rs.getObject(1,UUID.class),management.parse(rs.getString(2))));
        for (var job : pending) runner.execute(() -> run(job.getKey(),job.getValue()));
    }

    private void run(UUID id, JsonNode config) {
        long started = System.nanoTime();
        var stats = new ArrayList<Probe>();
        String terminal = "SUCCEEDED", reason = null;
        try {
            Spec spec = mapper.treeToValue(config,Spec.class);
            long deadline = started+Duration.ofSeconds(spec.durationSeconds).toNanos();
            while (stats.size()<spec.requests && System.nanoTime()<deadline) {
                if (cancelled(id)) { terminal = "CANCELLED"; break; }
                int count = Math.min(spec.concurrency,spec.requests-stats.size());
                var batch = new ArrayList<Callable<Probe>>(count);
                for (int i=0;i<count;i++) batch.add(() -> probe(spec.mode,id));
                long remaining = Math.max(1,deadline-System.nanoTime());
                for (var done : calls.invokeAll(batch,remaining,TimeUnit.NANOSECONDS)) {
                    if (!done.isCancelled()) stats.add(done.get());
                }
                sql.update("UPDATE ops.ai_gateway_load_tests SET processed=? WHERE id=? AND status='RUNNING'",stats.size(),id);
                if ("LIVE".equals(spec.mode) && !stats.isEmpty()) {
                    var last = stats.getLast();
                    if (!last.ok || stats.stream().mapToLong(value -> Math.max(96,value.tokens)).sum()+96>spec.maxTokens) {
                        if (!last.ok) { terminal = "FAILED"; reason = last.failure; }
                        break;
                    }
                    TimeUnit.SECONDS.sleep(2);
                }
            }
            if (cancelled(id)) terminal = "CANCELLED";
            if (System.nanoTime()>=deadline && stats.size()<spec.requests && reason==null) reason = "TIME_BUDGET_REACHED";
        } catch (Exception error) {
            terminal = "FAILED";
            reason = "WORKER_FAILURE";
            if (error instanceof InterruptedException) Thread.currentThread().interrupt();
        }
        sql.update("""
                UPDATE ops.ai_gateway_load_tests SET status=CASE WHEN cancel_requested THEN 'CANCELLED' ELSE ? END,
                    processed=?,result=cast(? as jsonb),reason=?,finished_at=now()
                WHERE id=? AND status='RUNNING'
                """,terminal,stats.size(),mapper.valueToTree(summarize(stats,System.nanoTime()-started)).toString(),reason,id);
    }

    private boolean cancelled(UUID id) {
        return Boolean.TRUE.equals(sql.queryForObject("SELECT cancel_requested FROM ops.ai_gateway_load_tests WHERE id=?",
                Boolean.class,id));
    }
    private Probe probe(String mode, UUID id) {
        long started = System.nanoTime();
        try {
            JsonNode response = client.loadProbe(mode,"load-" + id + "-" + UUID.randomUUID().toString().substring(0,8));
            boolean ok = response.path("ok").asBoolean();
            return new Probe(ok,elapsed(started),response.path("status").asInt(ok ? 200 : 0),
                    response.path("latencyMs").isNumber() ? response.path("latencyMs").asDouble() : null,
                    response.path("queueMs").isNumber() ? response.path("queueMs").asDouble() : null,
                    response.path("alias").asText(null),
                    ok ? null : response.path("category").asText("PROVIDER_FAILED"),
                    response.path("inputTokens").asLong() + response.path("outputTokens").asLong());
        } catch (BusinessException error) {
            return new Probe(false,elapsed(started),error.getStatus().value(),null,null,null,error.getErrorCode(),0);
        }
    }
    private long elapsed(long start) { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start); }

    static Map<String,Object> summarize(List<Probe> probes, long elapsed) {
        long count = probes.size(), successes = probes.stream().filter(Probe::ok).count();
        long rate = probes.stream().filter(probe -> probe.status == 429).count();
        var latencies = probes.stream().mapToLong(Probe::latencyMs).sorted().toArray();
        var result = new LinkedHashMap<String,Object>();
        result.put("requests",count);
        result.put("successes",successes);
        result.put("failures",count-successes);
        result.put("successRate",count == 0 ? null : successes*100.0/count);
        result.put("errorRate",count == 0 ? null : (count-successes)*100.0/count);
        result.put("http429Rate",count == 0 ? null : rate*100.0/count);
        result.put("throughputPerSecond",elapsed <= 0 ? null : count*1_000_000_000.0/elapsed);
        result.put("averageLatencyMs",count == 0 ? null : Arrays.stream(latencies).average().orElseThrow());
        result.put("p50LatencyMs",percentile(latencies,.50));
        result.put("p95LatencyMs",percentile(latencies,.95));
        result.put("p99LatencyMs",percentile(latencies,.99));
        result.put("averageProviderMs",probes.stream().map(Probe::providerMs).filter(Objects::nonNull)
                .mapToDouble(Double::doubleValue).average().stream().boxed().findFirst().orElse(null));
        var queues = probes.stream().map(Probe::queueMs).filter(Objects::nonNull).mapToDouble(Double::doubleValue).sorted().toArray();
        result.put("averageQueueMs",queues.length == 0 ? null : Arrays.stream(queues).average().orElseThrow());
        result.put("p95QueueMs",queues.length == 0 ? null : queues[(int)Math.ceil(queues.length*.95)-1]);
        result.put("keyDistribution",probes.stream().map(Probe::alias).filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.groupingBy(alias -> alias,TreeMap::new,java.util.stream.Collectors.counting())));
        result.put("tokensUsed",probes.stream().mapToLong(Probe::tokens).sum());
        return result;
    }
    private static Long percentile(long[] sorted, double fraction) {
        return sorted.length == 0 ? null : sorted[(int)Math.ceil(sorted.length*fraction)-1];
    }

    private static final String DETAILS = """
            SELECT id,actor_id,mode,service,status,config::text,processed,result::text,reason,cancel_requested,
                   created_at,started_at,finished_at FROM ops.ai_gateway_load_tests
            """;
    private List<Job> query(String suffix, Object... args) {
        return sql.query(DETAILS+suffix, (rs,i) -> new Job(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getString(3),
                rs.getString(4),rs.getString(5),management.parse(rs.getString(6)),rs.getInt(7),
                rs.getString(8)==null ? null : management.parse(rs.getString(8)),rs.getString(9),rs.getBoolean(10),
                rs.getTimestamp(11).toInstant(),rs.getTimestamp(12)==null ? null : rs.getTimestamp(12).toInstant(),
                rs.getTimestamp(13)==null ? null : rs.getTimestamp(13).toInstant()),args);
    }
    List<Job> list(int page, int size) {
        GatewayManagement.bounds(page,size);
        return query(" ORDER BY created_at DESC,id LIMIT ? OFFSET ?",size,(long)page*size);
    }
    Job one(UUID id) {
        var rows = query(" WHERE id=?",id);
        if (rows.isEmpty()) throw GatewayClient.error("GATEWAY_LOAD_TEST_NOT_FOUND",HttpStatus.NOT_FOUND);
        return rows.getFirst();
    }
    @Transactional
    public Job cancel(UUID id, UUID actor) {
        Job before = one(id);
        if (sql.update("""
                UPDATE ops.ai_gateway_load_tests SET cancel_requested=true,
                    status=CASE WHEN status='QUEUED' THEN 'CANCELLED' ELSE status END,
                    finished_at=CASE WHEN status='QUEUED' THEN now() ELSE finished_at END
                WHERE id=? AND status IN ('QUEUED','RUNNING') AND NOT cancel_requested
                """,id)==1) {
            management.auditChange(actor,"AI_GATEWAY_LOAD_TEST_CANCELLED",Map.of("id",id.toString(),"status",before.status),
                    Map.of("id",id.toString(),"status","CANCEL_REQUESTED"));
        }
        return one(id);
    }
    @PreDestroy
    void shutdown() {
        runner.shutdownNow();
        calls.shutdownNow();
    }
}
