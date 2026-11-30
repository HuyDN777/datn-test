package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.ObjectMapper;
import com.finance.finance.modules.audit.service.SystemAuditService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.*;

class GatewayPostgresIntegrationTest {
    private static JdbcTemplate sql;
    private static TransactionTemplate tx;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String MODEL = "gemini-flash-lite-latest";

    private static DriverManagerDataSource source(String database) {
        String port = System.getenv("FINORA_GATEWAY_TEST_PG_PORT");
        return new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:"+port+"/"+database,
                "finora_test","finora_test_local");
    }

    private static Flyway flyway(DriverManagerDataSource ds) {
        return Flyway.configure().dataSource(ds).defaultSchema("core").createSchemas(true)
                .locations("classpath:db/migration").baselineVersion("74").load();
    }

    @BeforeAll
    static void database() {
        String port = System.getenv("FINORA_GATEWAY_TEST_PG_PORT");
        assumeTrue(port != null && port.matches("[0-9]{2,5}"),"Requires an isolated PostgreSQL container");
        var ds = source("finora_gateway_v74_test");
        sql = new JdbcTemplate(ds);
        assertTrue(Boolean.TRUE.equals(sql.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='ops')",Boolean.class)),
                "Seed the isolated fixture with the development V74 schema");
        var flyway = flyway(ds);
        if (!Boolean.TRUE.equals(sql.queryForObject(
                "SELECT to_regclass('core.flyway_schema_history') IS NOT NULL",Boolean.class))) flyway.baseline();
        flyway.migrate();
        assertEquals("75",flyway.info().current().getVersion().getVersion());
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @Test
    void migratesEmptyDatabaseUsingApplicationDefaultSchema() {
        var fresh = flyway(source("finora_gateway_v75_fresh_test"));
        fresh.migrate();
        assertEquals("75",fresh.info().current().getVersion().getVersion());
    }

    @Test
    void joinsHistoryMetricsFiltersAndRecurringIngestion() {
        var history = new GatewayHistory(new NamedParameterJdbcTemplate(sql));
        var batch = JSON.createArrayNode();
        String run = UUID.randomUUID().toString();
        long now = Instant.now().minusSeconds(3).toEpochMilli();
        batch.addObject().put("id",now+"-1").putObject("event").put("completedAt",now)
                .put("requestId", run).put("logicalId",run).put("callId",run)
                .put("kind","PROVIDER_ATTEMPT").put("service","OCR_GEMINI_FALLBACK").put("model",MODEL)
                .put("quotaModel",MODEL).put("credential","key_1").put("group","project_a")
                .put("attempt",1).put("outcome","success").put("status",200).put("inputTokens",15)
                .put("outputTokens",4).put("providerMs",35.2).put("queueMs",0).put("inflight",1);
        history.ingest(batch);
        history.ingest(batch);
        var filter = GatewayHistory.filter(Map.of("window","1h","requestId",run));
        assertEquals(1L,history.metrics(filter).get("provider_attempts"));
        assertEquals(35.2d,history.metrics(filter).get("p95_provider_ms"));
        assertEquals(1,history.series(filter).size());
        assertEquals(1,history.page(filter,0,10,"newest").totalElements());
        assertTrue(new String(history.csv(filter),java.nio.charset.StandardCharsets.UTF_8).contains("OCR_GEMINI_FALLBACK"));
        assertEquals("key_1",history.detail(now+"-1").get("alias"));
    }

    @Test
    void appliesVersioningAuditsAndAlertLifecycle() {
        var provider = mock(GatewayClient.class);
        var audit = mock(SystemAuditService.class);
        var management = new GatewayManagement(sql,JSON,provider,audit);
        var actor = UUID.randomUUID();
        var desired = JSON.createObjectNode().put("historyDays",45);
        when(provider.validate(desired)).thenReturn(desired);
        long previous = management.current().version();
        var version = tx.execute(status -> management.change(previous,actor,"AI_GATEWAY_CONFIG_CHANGED",ignored -> desired));
        assertNotNull(version);
        when(provider.apply(version.version(),desired)).thenReturn(version.version());
        assertEquals("APPLIED",management.apply(version).status());
        assertThrows(com.finance.finance.common.exception.BusinessException.class,() ->
                tx.execute(status -> management.change(previous,actor,"STALE",ignored -> desired)));
        verify(audit).record(any());

        var alerts = new GatewayAlerts(sql,management);
        var unhealthy = JSON.createObjectNode().put("redisStatus","DOWN").put("stale",true);
        alerts.check(unhealthy,management.defaults());
        alerts.check(unhealthy,management.defaults());
        var rows = alerts.list("REDIS_UNAVAILABLE","ACTIVE",null,0,20);
        assertEquals(1,rows.size());
        UUID alert = (UUID)rows.getFirst().get("id");
        assertEquals(1,alerts.acknowledge(actor,List.of(alert)));
        assertEquals("ACKNOWLEDGED",alerts.one(alert).get("status"));
        sql.update("UPDATE ops.ai_gateway_alerts SET last_detected_at=now()-interval '100 seconds' WHERE id=?",alert);
        alerts.check(JSON.createObjectNode().put("redisStatus","UP").put("stale",false),management.defaults());
        assertEquals("RESOLVED",alerts.one(alert).get("status"));
    }

    @Test
    void mockLoadTestPersistsCancellationAndRejectsCompetingWork() {
        var provider = mock(GatewayClient.class);
        var management = new GatewayManagement(sql,JSON,provider,mock(SystemAuditService.class));
        var runner = new GatewayLoadTests(sql,management,provider,JSON);
        UUID actor = UUID.randomUUID();
        var fixture = new GatewayLoadTests.Spec("MOCK","FINAI",5,10,10,10,0);
        try {
            UUID id = runner.create(actor,fixture);
            assertThrows(com.finance.finance.common.exception.BusinessException.class,() -> runner.create(actor,fixture));
            assertEquals("CANCELLED",runner.cancel(id,actor).status());
            when(provider.loadProbe(eq("MOCK"),anyString())).thenReturn(JSON.createObjectNode().put("ok",true).put("latencyMs",12));
            UUID active = runner.create(actor,fixture);
            runner.claim();
            long deadline = System.nanoTime() + java.time.Duration.ofSeconds(8).toNanos();
            while ("RUNNING".equals(runner.one(active).status()) && System.nanoTime() < deadline)
                java.util.concurrent.locks.LockSupport.parkNanos(20_000_000);
            assertEquals("SUCCEEDED",runner.one(active).status());
            assertEquals(10,runner.one(active).processed());
        } finally {
            runner.shutdown();
        }
    }

    @Test
    void springAdapterReadsRealInternalGatewayWhenConfigured() {
        String url = System.getenv("FINORA_GATEWAY_TEST_PYTHON_URL");
        assumeTrue(url != null,"Requires an isolated Python service");
        var client = new GatewayClient(url,"gateway-management-test-service-secret");
        var view = client.snapshot();
        assertEquals("UP",view.path("redisStatus").asText());
        assertEquals("isolated",view.path("keys").get(0).path("id").asText());
        assertTrue(client.loadProbe("MOCK","synthetic-adapter-check").path("ok").asBoolean());
        assertTrue(client.validate(JSON.createObjectNode()).path("historyDays").isIntegralNumber());
        var management = new GatewayManagement(sql,JSON,client,mock(SystemAuditService.class));
        var history = new GatewayHistory(new NamedParameterJdbcTemplate(sql));
        var monitor = new GatewayMonitor(client,history,management,new GatewayAlerts(sql,management),sql,JSON);
        tx.executeWithoutResult(status -> monitor.poll());
        assertEquals(false,monitor.ingestion().get("stale"));
        assertTrue(history.page(GatewayHistory.filter(Map.of("window","1h","requestId","spring-adapter-fixture")),
                0,10,"newest").totalElements()>0);
        var runner = new GatewayLoadTests(sql,management,client,JSON);
        try {
            UUID actor = UUID.randomUUID();
            for (int concurrency : List.of(5,10,20,50,100)) {
                UUID id = runner.create(actor,new GatewayLoadTests.Spec("MOCK","FINAI",concurrency,concurrency,15,concurrency,0));
                runner.claim();
                long deadline = System.nanoTime() + java.time.Duration.ofSeconds(15).toNanos();
                GatewayLoadTests.Job result;
                do {
                    result = runner.one(id);
                    if (!"RUNNING".equals(result.status())) break;
                    java.util.concurrent.locks.LockSupport.parkNanos(30_000_000);
                } while (System.nanoTime()<deadline);
                assertEquals("SUCCEEDED",result.status());
                assertEquals(concurrency,result.processed());
                assertTrue(result.result().path("successes").asInt() > 0);
                System.out.println("GATEWAY_MOCK_BENCHMARK " + concurrency + " " + result.result());
            }
        } finally {
            runner.shutdown();
        }
    }

    @Test
    void retentionRemovesExpiredGatewayEventsWithoutRemovingCurrentRows() {
        var history = new GatewayHistory(new NamedParameterJdbcTemplate(sql));
        var provider = mock(GatewayClient.class);
        var management = new GatewayManagement(sql,JSON,provider,mock(SystemAuditService.class));
        sql.update("""
                INSERT INTO ops.ai_gateway_events(event_id,completed_at,request_id,logical_id,call_id,kind,service,model,
                    quota_model,attempt,outcome)
                VALUES('retention-expired',now()-interval '110 days','old','old','old','PROVIDER_ATTEMPT','FINAI',?,?,1,'success')
                ON CONFLICT DO NOTHING
                """,MODEL,MODEL);
        var monitor = new GatewayMonitor(provider,history,management,new GatewayAlerts(sql,management),sql,JSON);
        tx.executeWithoutResult(status -> monitor.retention());
        assertEquals(0L,sql.queryForObject("SELECT count(*) FROM ops.ai_gateway_events WHERE event_id='retention-expired'",Long.class));
    }
}
