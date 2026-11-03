package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import com.finance.finance.common.exception.BusinessException;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

@Service
@RequiredArgsConstructor
class GatewayMonitor {
    private final GatewayClient client;
    private final GatewayHistory history;
    private final GatewayManagement management;
    private final GatewayAlerts alerts;
    private final JdbcTemplate sql;
    private final ObjectMapper mapper;
    private JsonNode cached;
    private Instant fetchAfter = Instant.EPOCH;

    synchronized JsonNode snapshot() {
        Instant now = Instant.now();
        if (cached != null && now.isBefore(fetchAfter)) return cached;
        try {
            cached = client.snapshot();
        } catch (BusinessException unavailable) {
            ObjectNode old = cached instanceof ObjectNode document ? document.deepCopy() : mapper.createObjectNode();
            old.put("stale",true).put("gatewayStatus","DOWN").put("errorCode",unavailable.getErrorCode());
            cached = old;
        }
        fetchAfter = now.plusSeconds(5);
        return cached;
    }

    synchronized void invalidate() { fetchAfter = Instant.EPOCH; }

    @Scheduled(fixedDelayString = "${app.ai-gateway.poll-ms:5000}", initialDelay = 3000)
    @Transactional
    public void poll() {
        if (!Boolean.TRUE.equals(sql.queryForObject("SELECT pg_try_advisory_xact_lock(750122)",Boolean.class))) return;
        var desired = management.current();
        var health = snapshot();
        if (desired.version() > 0 && health.path("effectiveVersion").asLong(-1) < desired.version()) {
            if ("APPLIED".equals(management.apply(desired).status())) invalidate();
        }
        if ("UP".equals(health.path("redisStatus").asText())) {
            try {
                String cursor = sql.queryForObject("SELECT stream_cursor FROM ops.ai_gateway_state WHERE id=1",String.class);
                JsonNode rows = client.events(cursor);
                history.ingest(rows);
                if (!rows.isEmpty()) cursor = rows.get(rows.size()-1).path("id").asText();
                sql.update("UPDATE ops.ai_gateway_state SET stream_cursor=?,ingested_at=now() WHERE id=1",cursor);
            } catch (BusinessException unavailable) {
                invalidate();
            }
        }
        alerts.check(health,desired.config());
    }

    public java.util.Map<String,Object> ingestion() {
        return sql.queryForMap("""
                SELECT ingested_at, (ingested_at IS NULL OR ingested_at<now()-interval '20 seconds') AS stale
                FROM ops.ai_gateway_state WHERE id=1
                """);
    }

    @Scheduled(fixedDelay = 3600000, initialDelay = 60000)
    @Transactional
    public void retention() {
        if (!Boolean.TRUE.equals(sql.queryForObject("SELECT pg_try_advisory_xact_lock(750123)", Boolean.class))) return;
        JsonNode config = management.current().config();
        for (var target : List.of(List.of("ai_gateway_events","event_id","completed_at","historyDays"),
                List.of("ai_gateway_alerts","id","resolved_at","alertDays"),List.of("ai_gateway_load_tests","id","finished_at","loadTestDays"))) {
            String table = "ops." + target.get(0), id = target.get(1), time = target.get(2);
            sql.update("DELETE FROM " + table + " WHERE " + id + " IN (SELECT " + id + " FROM " + table
                    + " WHERE " + time + "<now()-make_interval(days=>?) ORDER BY " + time + " LIMIT 10000)",
                    config.path(target.get(3)).asInt(35));
        }
        sql.update("DELETE FROM ops.ai_gateway_rate_limits WHERE next_at<now()");
    }
}
