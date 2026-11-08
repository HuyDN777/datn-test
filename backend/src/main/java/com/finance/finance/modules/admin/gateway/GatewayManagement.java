package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.model.AuditSource;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;
import java.util.function.UnaryOperator;

@Service
@RequiredArgsConstructor
class GatewayManagement {
    private final JdbcTemplate sql;
    private final ObjectMapper mapper;
    private final GatewayClient client;
    private final SystemAuditService audit;

    private static final int CONFIG_LOCK = 750121;
    private static final String VERSIONS = "SELECT version,config::text,actor_id,change_type,created_at FROM ops.ai_gateway_config_versions";

    record Version(long version, JsonNode config, UUID actorId, String changeType, Instant createdAt) {}
    record Applied(Version desired, Long effectiveVersion, String status) {}

    JsonNode defaults() {
        return mapper.createObjectNode().setAll(Map.ofEntries(
                Map.entry("keys",mapper.createObjectNode()), Map.entry("limits",mapper.createObjectNode()),
                Map.entry("safetyMarginPercent",mapper.getNodeFactory().numberNode(0)),
                Map.entry("quotaWarningPercent",mapper.getNodeFactory().numberNode(80)),
                Map.entry("quotaCriticalPercent",mapper.getNodeFactory().numberNode(95)),
                Map.entry("latencyWarningMs",mapper.nullNode()), Map.entry("errorWarningPercent",mapper.nullNode()),
                Map.entry("queueWarningMs",mapper.nullNode()), Map.entry("historyDays",mapper.getNodeFactory().numberNode(35)),
                Map.entry("alertDays",mapper.getNodeFactory().numberNode(60)), Map.entry("loadTestDays",mapper.getNodeFactory().numberNode(30))));
    }
    private List<Version> query(String suffix, Object... args) {
        return sql.query(VERSIONS + suffix, (rs,i) -> new Version(rs.getLong(1), parse(rs.getString(2)),
                rs.getObject(3, UUID.class),rs.getString(4),rs.getTimestamp(5).toInstant()), args);
    }
    Version current() {
        var rows = query(" ORDER BY version DESC LIMIT 1");
        return rows.isEmpty() ? new Version(0,defaults(),null,"DEFAULTS",null) : rows.getFirst();
    }
    Version version(long version) {
        if (version == 0) return new Version(0,defaults(),null,"DEFAULTS",null);
        var rows = query(" WHERE version=?",version);
        if (rows.isEmpty()) throw GatewayClient.error("GATEWAY_VERSION_NOT_FOUND", HttpStatus.NOT_FOUND);
        return rows.getFirst();
    }
    List<Version> versions(int page, int size) {
        bounds(page,size);
        return query(" ORDER BY version DESC LIMIT ? OFFSET ?",size,(long)page*size);
    }
    List<Version> quotaVersions(int page, int size) {
        bounds(page,size);
        return query("""
                 WHERE change_type IN ('AI_GATEWAY_QUOTA_CHANGED','AI_GATEWAY_CONFIG_CHANGED',
                    'AI_GATEWAY_CONFIG_RESET','AI_GATEWAY_CONFIG_ROLLBACK')
                 ORDER BY version DESC LIMIT ? OFFSET ?
                """,size,(long)page*size);
    }
    JsonNode parse(String input) {
        try { return mapper.readTree(input); }
        catch (tools.jackson.core.JacksonException invalid) { throw new IllegalStateException("Invalid persisted gateway JSON"); }
    }
    JsonNode validate(JsonNode input) {
        if (input == null || !input.isObject())
            throw GatewayClient.error("INVALID_GATEWAY_CONFIGURATION", HttpStatus.UNPROCESSABLE_ENTITY);
        return client.validate(input);
    }

    @Transactional
    public Version change(long expected, UUID actor, String type, UnaryOperator<JsonNode> patch) {
        sql.execute("SELECT pg_advisory_xact_lock(" + CONFIG_LOCK + ")");
        Version old = current();
        if (expected != old.version) throw GatewayClient.error("GATEWAY_VERSION_CONFLICT", HttpStatus.CONFLICT);
        JsonNode policy = validate(patch.apply(old.config.deepCopy()));
        var saved = sql.queryForMap("""
                INSERT INTO ops.ai_gateway_config_versions(config,actor_id,change_type)
                VALUES (cast(? as jsonb),?,?) RETURNING version,created_at
                """, policy.toString(), actor, type);
        long version = ((Number)saved.get("version")).longValue();
        auditChange(actor, type, Map.of("version", old.version, "configuration", auditConfig(old.config)),
                Map.of("version",version,"configuration",auditConfig(policy)));
        return new Version(version,policy,actor,type,((java.sql.Timestamp)saved.get("created_at")).toInstant());
    }

    private Map<String,Object> auditConfig(JsonNode config) {
        var values = new LinkedHashMap<String,Object>();
        flatten("",config,values);
        return values;
    }

    private void flatten(String path, JsonNode value, Map<String,Object> values) {
        if (value.isObject()) {
            value.properties().forEach(field -> flatten(
                    path.isEmpty() ? field.getKey() : path + "." + field.getKey(),field.getValue(),values));
        } else {
            values.put(path, mapper.convertValue(value,Object.class));
        }
    }

    void auditChange(UUID actor, String type, Map<String,Object> before, Map<String,Object> after) {
        audit.record(AuditEventRequest.builder().eventType(AuditEventType.ADMIN_RESOURCE_MUTATION)
                .actorId(actor).source(AuditSource.ADMIN_PORTAL).resourceType("AI_GATEWAY").reasonCode(type)
                .oldValues(before).newValues(after).changedFields(new ArrayList<>(after.keySet()))
                .allowlistedKeys(Set.of("version","configuration","id","status","expectedVersion","mode","alias","count"))
                .build());
    }

    Applied apply(Version desired) {
        try {
            long effective = desired.version == 0 ? client.snapshot().path("effectiveVersion").asLong(-1)
                    : client.apply(desired.version, desired.config);
            return new Applied(desired, effective >= 0 ? effective : null,
                    effective == desired.version ? "APPLIED" : "APPLY_PENDING");
        } catch (BusinessException unavailable) {
            return new Applied(desired,null,"APPLY_PENDING");
        }
    }

    Applied config(JsonNode snapshot) {
        Version desired = current();
        long effective = snapshot.path("effectiveVersion").asLong(-1);
        boolean fresh = !snapshot.path("stale").asBoolean(true) && effective >= 0;
        return new Applied(desired, fresh ? effective : null,
                fresh && effective == desired.version ? "APPLIED" : "APPLY_PENDING");
    }

    JsonNode withKey(JsonNode config, String alias, JsonNode body) {
        if (!alias.matches("[A-Za-z0-9_-]{1,80}") || body == null || !body.isObject())
            throw GatewayClient.error("INVALID_GATEWAY_CONFIGURATION", HttpStatus.UNPROCESSABLE_ENTITY);
        ObjectNode keys = ((ObjectNode)config).withObjectProperty("keys");
        ObjectNode fields = keys.withObjectProperty(alias);
        body.properties().forEach(entry -> fields.set(entry.getKey(),entry.getValue()));
        return config;
    }
    JsonNode withQuota(JsonNode config, String group, String model, JsonNode values) {
        if (!group.matches("[A-Za-z0-9_-]{1,80}") || !model.matches("[A-Za-z0-9_.-]{1,80}") || values == null || !values.isObject())
            throw GatewayClient.error("INVALID_GATEWAY_CONFIGURATION", HttpStatus.UNPROCESSABLE_ENTITY);
        ((ObjectNode)config).withObjectProperty("limits").withObjectProperty(group).set(model,values);
        return config;
    }

    void rateLimit(UUID actor, String operation, int seconds) {
        int allowed = sql.update("""
                INSERT INTO ops.ai_gateway_rate_limits(actor_id,operation,next_at)
                VALUES (?,?,now()+make_interval(secs=>?))
                ON CONFLICT(actor_id,operation) DO UPDATE SET next_at=excluded.next_at
                WHERE ops.ai_gateway_rate_limits.next_at <= now()
                """, actor, operation, seconds);
        if (allowed == 0) throw new BusinessException("Gateway operation rate limited", "GATEWAY_RATE_LIMITED",
                HttpStatus.TOO_MANY_REQUESTS, seconds);
    }

    static void bounds(int page, int size) {
        if (page < 0 || page > 10000 || size < 1 || size > 100)
            throw GatewayClient.error("INVALID_GATEWAY_PAGE",HttpStatus.BAD_REQUEST);
    }
}
