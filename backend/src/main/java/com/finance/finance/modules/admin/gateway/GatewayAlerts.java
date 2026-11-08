package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
@RequiredArgsConstructor
class GatewayAlerts {
    private static final String STATUS = "CASE WHEN resolved_at IS NOT NULL THEN 'RESOLVED' "
            + "WHEN acknowledged_at IS NOT NULL THEN 'ACKNOWLEDGED' ELSE 'ACTIVE' END";
    private static final String SELECT = "SELECT *, " + STATUS + " AS status, replace(type,'_',' ') AS title FROM ops.ai_gateway_alerts";
    private final JdbcTemplate sql;
    private final GatewayManagement management;

    record Signal(String type, String severity, String scope, String group, String alias,String service, Double value, Double limit) {
        String fingerprint() { return type + ":" + scope; }
    }

    void check(JsonNode health, JsonNode config) {
        var signals = new ArrayList<Signal>();
        if ("GATEWAY_CONFIGURATION_ERROR".equals(health.path("errorCode").asText())) {
            signals.add(new Signal("CONFIGURATION_ERROR","CRITICAL","gateway",null,null,null,null,null));
        }
        if ("DOWN".equals(health.path("redisStatus").asText())) {
            signals.add(new Signal("REDIS_UNAVAILABLE","CRITICAL","redis",null,null,null,null,null));
        }
        if ("DOWN".equals(health.path("gatewayStatus").asText())) {
            signals.add(new Signal("GATEWAY_UNAVAILABLE","CRITICAL","gateway",null,null,null,null,null));
        }
        if (!health.path("stale").asBoolean(true)) {
            for (var group : health.path("quotaGroups")) {
                group.path("metrics").properties().forEach(dimension -> {
                    String id = group.path("id").asText(), model = group.path("model").asText();
                    String scope = id + ":" + model + ":" + dimension.getKey();
                    var usage = dimension.getValue();
                    if (usage.path("usagePercentage").isNumber()) {
                        double percent = usage.path("usagePercentage").asDouble();
                        double warning = config.path("quotaWarningPercent").asDouble(80);
                        double critical = config.path("quotaCriticalPercent").asDouble(95);
                        if (percent >= 100) signals.add(new Signal("QUOTA_EXHAUSTED","CRITICAL",scope,id,null,null,percent,100d));
                        else if (percent >= critical) signals.add(new Signal("QUOTA_CRITICAL","CRITICAL",scope,id,null,null,percent,critical));
                        else if (percent >= warning) signals.add(new Signal("QUOTA_WARNING","WARNING",scope,id,null,null,percent,warning));
                    } else if ("UNCONFIGURED".equals(usage.path("status").asText())
                            && !dimension.getKey().equals("concurrency") && group.path("activeModel").asBoolean(false)) {
                        signals.add(new Signal("QUOTA_UNCONFIGURED","INFO",scope,id,null,null,null,null));
                    }
                });
            }
            for (var key : health.path("keys")) {
                String id = key.path("id").asText(), group = key.path("quotaGroup").asText();
                String type = switch (key.path("runtimeStatus").asText()) {
                    case "INVALID" -> "API_KEY_INVALID";
                    case "COOLDOWN" -> "API_KEY_COOLDOWN";
                    case "UNAVAILABLE" -> "API_KEY_UNAVAILABLE";
                    default -> null;
                };
                if (type != null) signals.add(new Signal(type,"WARNING",id,group,id,null,null,null));
                if (key.path("circuitOpen").asBoolean()) {
                    signals.add(new Signal("CIRCUIT_BREAKER_OPEN","WARNING",id,group,id,null,null,null));
                }
            }
        }
        var window = sql.queryForMap("""
                SELECT count(*) FILTER(WHERE http_status=429 OR outcome IN ('rate','daily')) rate,
                    count(*) FILTER(WHERE http_status BETWEEN 500 AND 599 OR outcome='network') errors,
                    count(*) FILTER(WHERE outcome='timeout') timeouts,
                    count(*) FILTER(WHERE outcome='busy') busy,
                    percentile_cont(0.95) WITHIN GROUP(ORDER BY provider_ms) p95,
                    coalesce(avg(queue_ms),0) queue,
                    100.0*count(*) FILTER(WHERE outcome<>'success' AND kind='PROVIDER_ATTEMPT') /
                        nullif(count(*) FILTER(WHERE kind='PROVIDER_ATTEMPT'),0) fail_rate
                FROM ops.ai_gateway_events
                WHERE completed_at>=now()-interval '2 minutes' AND test_mode IS NULL
                """);
        for (var check : Map.of("rate","PROVIDER_RATE_LIMIT","errors","PROVIDER_ERROR",
                "timeouts","REQUEST_TIMEOUT","busy","QUEUE_OVERLOAD").entrySet()) {
            if (((Number)window.get(check.getKey())).longValue() > 0)
                signals.add(new Signal(check.getValue(),"WARNING","production",null,null,null,
                        ((Number)window.get(check.getKey())).doubleValue(),null));
        }
        threshold(signals,window,config,"p95","latencyWarningMs","HIGH_LATENCY");
        threshold(signals,window,config,"fail_rate","errorWarningPercent","HIGH_ERROR_RATE");
        threshold(signals,window,config,"queue","queueWarningMs","QUEUE_OVERLOAD");
        var active = new LinkedHashMap<String,Signal>();
        signals.forEach(signal -> active.putIfAbsent(signal.fingerprint(),signal));
        active.values().forEach(this::upsert);
        if (!health.path("stale").asBoolean(true)) {
            for (var row : sql.queryForList("""
                    SELECT id, fingerprint FROM ops.ai_gateway_alerts
                    WHERE resolved_at IS NULL AND last_detected_at < now()-interval '90 seconds'
                    """)) {
                if (!active.containsKey(row.get("fingerprint"))) sql.update(
                        "UPDATE ops.ai_gateway_alerts SET resolved_at=now() WHERE id=? AND resolved_at IS NULL",row.get("id"));
            }
        }
    }

    private void threshold(List<Signal> list, Map<String,Object> metrics, JsonNode config, String key, String field, String type) {
        if (config.path(field).isNumber() && metrics.get(key) instanceof Number value
                && value.doubleValue() >= config.path(field).asDouble()) {
            list.add(new Signal(type,"WARNING","production",null,null,null,value.doubleValue(),config.path(field).asDouble()));
        }
    }

    private void upsert(Signal signal) {
        sql.update("""
                INSERT INTO ops.ai_gateway_alerts(id,fingerprint,type,severity,quota_group,alias,service,metric_value,threshold)
                VALUES(?,?,?,?,?,?,?,?,?)
                ON CONFLICT (fingerprint) WHERE resolved_at IS NULL DO UPDATE
                SET occurrences=ops.ai_gateway_alerts.occurrences+
                    CASE WHEN ops.ai_gateway_alerts.last_detected_at<=now()-interval '30 seconds' THEN 1 ELSE 0 END,
                    last_detected_at=CASE WHEN ops.ai_gateway_alerts.last_detected_at<=now()-interval '30 seconds'
                        THEN now() ELSE ops.ai_gateway_alerts.last_detected_at END,
                    metric_value=excluded.metric_value,threshold=excluded.threshold,severity=excluded.severity
                """, UUID.randomUUID(),signal.fingerprint(),signal.type,signal.severity,signal.group,signal.alias,
                signal.service,signal.value,signal.limit);
    }

    List<Map<String,Object>> list(String type, String status, String severity, int page, int size) {
        return list(type,status,severity,null,null,page,size);
    }
    List<Map<String,Object>> list(String type, String status, String severity, java.time.Instant from,
                                  java.time.Instant to, int page, int size) {
        GatewayManagement.bounds(page,size);
        if (from != null && to != null && !from.isBefore(to))
            throw GatewayClient.error("INVALID_GATEWAY_FILTER",HttpStatus.BAD_REQUEST);
        java.sql.Timestamp start = from == null ? null : java.sql.Timestamp.from(from);
        java.sql.Timestamp end = to == null ? null : java.sql.Timestamp.from(to);
        return sql.queryForList(SELECT + " WHERE (cast(? as text) IS NULL OR type=?) AND (cast(? as text) IS NULL OR "
                + STATUS + "=?) AND (cast(? as text) IS NULL OR severity=?)"
                + " AND (cast(? as timestamptz) IS NULL OR last_detected_at>=?)"
                + " AND (cast(? as timestamptz) IS NULL OR last_detected_at<?)"
                + " ORDER BY last_detected_at DESC,id LIMIT ? OFFSET ?",
                type,type,status,status,severity,severity,start,start,end,end,size,(long)page*size);
    }
    List<Map<String,Object>> summary() {
        return sql.queryForList("SELECT severity," + STATUS + " AS status,count(*) FROM ops.ai_gateway_alerts GROUP BY 1,2 ORDER BY 1,2");
    }
    Map<String,Object> one(UUID id) {
        var result = sql.queryForList(SELECT + " WHERE id=?",id);
        if (result.isEmpty()) throw GatewayClient.error("GATEWAY_ALERT_NOT_FOUND",HttpStatus.NOT_FOUND);
        return result.getFirst();
    }
    @Transactional
    public int acknowledge(UUID actor, List<UUID> ids) {
        if (ids == null || ids.isEmpty() || ids.size() > 100 || ids.stream().anyMatch(Objects::isNull))
            throw GatewayClient.error("INVALID_GATEWAY_ALERTS",HttpStatus.BAD_REQUEST);
        int updated = 0;
        for (UUID id : new LinkedHashSet<>(ids)) {
            if (sql.update("""
                    UPDATE ops.ai_gateway_alerts SET acknowledged_by=?,acknowledged_at=now()
                    WHERE id=? AND acknowledged_at IS NULL AND resolved_at IS NULL
                    """,actor,id)==1) {
                updated++;
                management.auditChange(actor,"AI_GATEWAY_ALERT_ACKNOWLEDGED",
                        Map.of("id",id.toString(),"status","ACTIVE"), Map.of("id",id.toString(),"status","ACKNOWLEDGED"));
            }
        }
        return updated;
    }
}
