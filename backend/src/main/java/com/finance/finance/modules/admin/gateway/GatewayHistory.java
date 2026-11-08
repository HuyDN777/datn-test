package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Service
@RequiredArgsConstructor
class GatewayHistory {
    private static final String TABLE = " ops.ai_gateway_events ";
    private static final String ROW = "SELECT *, 'GEMINI' AS provider, provider_ms+admission_ms AS attempt_total_ms FROM";
    private static final String ATTEMPT = "kind = 'PROVIDER_ATTEMPT'";
    private static final String TOTALS = """
            count(distinct logical_id) AS logical_requests,
            count(*) FILTER (WHERE kind='PROVIDER_ATTEMPT') AS provider_attempts,
            count(*) FILTER (WHERE kind='PROVIDER_ATTEMPT' AND outcome='success') AS successes,
            count(*) FILTER (WHERE kind='PROVIDER_ATTEMPT' AND outcome<>'success') AS failures,
            count(*) FILTER (WHERE kind='ADMISSION_REJECTED') AS admission_rejections,
            count(*) FILTER (WHERE kind='PROVIDER_ATTEMPT' AND attempt>1) AS retries,
            count(fallback_from) AS fallbacks,
            count(*) FILTER (WHERE http_status=429) AS http_429,
            count(*) FILTER (WHERE http_status BETWEEN 500 AND 599) AS http_5xx,
            count(*) FILTER (WHERE outcome='timeout') AS timeouts,
            coalesce(sum(input_tokens),0) AS input_tokens,
            coalesce(sum(output_tokens),0) AS output_tokens,
            avg(provider_ms) AS average_provider_ms,
            percentile_cont(0.50) WITHIN GROUP (ORDER BY provider_ms) AS p50_provider_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY provider_ms) AS p95_provider_ms,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY provider_ms) AS p99_provider_ms,
            avg(queue_ms) AS average_queue_ms, avg(admission_ms) AS average_admission_ms,
            avg(admission_ms-queue_ms) FILTER (WHERE admission_ms IS NOT NULL) AS average_overhead_ms,
            avg(provider_ms+admission_ms) AS average_attempt_ms,
            max(inflight) AS peak_group_concurrency
            """;
    private static final Map<String,String> FILTERS = Map.of("requestId","request_id","logicalId","logical_id",
            "alias","alias","group","quota_group","service","service","model","model","outcome","outcome",
            "kind","kind","testMode","test_mode");
    private final NamedParameterJdbcTemplate sql;

    record Filter(Instant from, Instant to, String where, MapSqlParameterSource arguments) {}

    static Filter filter(Map<String,String> query) {
        try {
            Instant to = query.containsKey("to") ? Instant.parse(query.get("to")) : Instant.now();
            if (to.isAfter(Instant.now().plusSeconds(300))) throw new IllegalArgumentException();
            String window = query.getOrDefault("window", "24h");
            var args = new MapSqlParameterSource().addValue("to", Timestamp.from(to));
            var predicates = new StringBuilder(" WHERE completed_at<:to");
            Instant from;
            if ("all".equals(window)) {
                from = Instant.EPOCH;
            } else {
                Duration span = switch (window) {
                    case "1h" -> Duration.ofHours(1);
                    case "24h" -> Duration.ofDays(1);
                    case "7d" -> Duration.ofDays(7);
                    case "30d" -> Duration.ofDays(30);
                    default -> throw new IllegalArgumentException();
                };
                from = query.containsKey("from") ? Instant.parse(query.get("from")) : to.minus(span);
                if (!from.isBefore(to) || Duration.between(from,to).compareTo(Duration.ofDays(31)) > 0)
                    throw new IllegalArgumentException();
                args.addValue("from", Timestamp.from(from));
                predicates.append(" AND completed_at>=:from");
            }
            boolean tests = "true".equals(query.get("includeTests"))
                    || query.containsKey("testMode") || List.of("HEALTH_CHECK","LOAD_TEST").contains(query.getOrDefault("service",""))
                    || List.of("HEALTH_CHECK","LOAD_TEST").contains(query.getOrDefault("eventType",""));
            if (!tests) predicates.append(" AND test_mode IS NULL");
            FILTERS.forEach((key, column) -> {
                String value = query.get(key);
                if (value != null) {
                    if (!value.matches("[a-zA-Z0-9_.-]{1,80}")) throw new IllegalArgumentException();
                    args.addValue(key, value);
                    predicates.append(" AND ").append(column).append("=:").append(key);
                }
            });
            if (query.containsKey("httpStatus")) {
                int status = Integer.parseInt(query.get("httpStatus"));
                if (status < 100 || status > 599) throw new IllegalArgumentException();
                predicates.append(" AND http_status=:httpStatus");
                args.addValue("httpStatus", status);
            }
            var event = query.getOrDefault("eventType", "");
            predicates.append(switch (event) {
                case "" -> "";
                case "REQUEST_SUCCESS" -> " AND kind='PROVIDER_ATTEMPT' AND outcome='success'";
                case "REQUEST_FAILED" -> " AND kind='PROVIDER_ATTEMPT' AND outcome<>'success'";
                case "RATE_LIMITED" -> " AND (http_status=429 OR outcome IN ('rate','daily','billing'))";
                case "RETRY" -> " AND kind='PROVIDER_ATTEMPT' AND attempt>1";
                case "KEY_FALLBACK" -> " AND fallback_from IS NOT NULL";
                case "TIMEOUT" -> " AND outcome='timeout'";
                case "OCR_GEMINI_FALLBACK", "HEALTH_CHECK", "LOAD_TEST" -> {
                    args.addValue("eventService", event);
                    yield " AND service=:eventService";
                }
                case "COOLDOWN_STARTED", "COOLDOWN_ENDED", "CIRCUIT_OPENED", "CIRCUIT_RECOVERED" -> {
                    args.addValue("transition",event);
                    yield " AND jsonb_exists(transitions,:transition)";
                }
                default -> throw new IllegalArgumentException();
            });
            return new Filter(from, to, predicates.toString(), args);
        } catch (RuntimeException invalid) {
            throw GatewayClient.error("INVALID_GATEWAY_FILTER", HttpStatus.BAD_REQUEST);
        }
    }

    Map<String,Object> metrics(Filter filter) {
        var result = sql.queryForMap("SELECT " + TOTALS + " FROM" + TABLE + filter.where, filter.arguments);
        long count = ((Number) result.get("provider_attempts")).longValue();
        long success = ((Number) result.get("successes")).longValue();
        result.put("success_rate", count == 0 ? null : success * 100.0 / count);
        result.put("error_rate", count == 0 ? null : (count - success) * 100.0 / count);
        long spanSeconds = filter.from.equals(Instant.EPOCH)
                ? Math.max(1, Duration.between(
                        Optional.ofNullable(sql.queryForObject("SELECT min(completed_at) FROM" + TABLE + filter.where, filter.arguments, Timestamp.class))
                                .map(Timestamp::toInstant).orElse(filter.to),
                        filter.to).toSeconds())
                : Math.max(1, Duration.between(filter.from, filter.to).toSeconds());
        result.put("throughput_per_second", (double) count / spanSeconds);
        result.put("peak_throughput_per_second", sql.queryForObject("SELECT coalesce(max(n),0) FROM (SELECT count(*) n FROM"
                + TABLE + filter.where + " AND " + ATTEMPT + " GROUP BY date_trunc('second',completed_at)) t", filter.arguments, Long.class));
        result.put("average_logical_elapsed_ms", sql.queryForObject("SELECT avg(elapsed) FROM (SELECT max(request_elapsed_ms) elapsed FROM"
                + TABLE + filter.where + " GROUP BY logical_id) t", filter.arguments, Double.class));
        return result;
    }

    List<Map<String,Object>> series(Filter filter) {
        long hours = Duration.between(filter.from, filter.to).toHours();
        long seconds = hours <= 1 ? 60 : hours <= 24 ? 300 : hours <= 168 ? 3600 : 14400;
        filter.arguments.addValue("seconds", seconds);
        return sql.queryForList("SELECT date_bin(make_interval(secs => :seconds),completed_at,timestamptz '2000-01-01 UTC') AS bucket,"
                + TOTALS + " FROM" + TABLE + filter.where + " GROUP BY 1 ORDER BY 1", filter.arguments);
    }

    List<Map<String,Object>> distribution(Filter filter, String dimension) {
        String column = switch (dimension) {
            case "alias" -> "alias";
            case "group" -> "quota_group";
            case "service" -> "service";
            case "model" -> "model";
            default -> throw GatewayClient.error("INVALID_GATEWAY_FILTER", HttpStatus.BAD_REQUEST);
        };
        return sql.queryForList("SELECT " + column + " AS dimension," + TOTALS + " FROM" + TABLE + filter.where
                + " AND " + column + " IS NOT NULL GROUP BY 1 ORDER BY provider_attempts DESC,1", filter.arguments);
    }

    record Page(List<Map<String,Object>> content, long totalElements, int page, int size) {}
    Page page(Filter filter, int page, int size, String sort) {
        if (page < 0 || page > 10000 || size < 1 || size > 100)
            throw GatewayClient.error("INVALID_GATEWAY_PAGE", HttpStatus.BAD_REQUEST);
        long total = sql.queryForObject("SELECT count(*) FROM" + TABLE + filter.where, filter.arguments, Long.class);
        String order = switch (sort) {
            case "newest" -> "completed_at DESC,event_id DESC";
            case "oldest" -> "completed_at,event_id";
            case "slowest" -> "provider_ms DESC NULLS LAST,completed_at DESC,event_id DESC";
            default -> throw GatewayClient.error("INVALID_GATEWAY_SORT", HttpStatus.BAD_REQUEST);
        };
        var rows = sql.queryForList(ROW + TABLE + filter.where + " ORDER BY " + order + " LIMIT :size OFFSET :offset",
                filter.arguments.addValue("size", size).addValue("offset", (long) page * size));
        rows.forEach(this::transitionValues);
        return new Page(rows, total, page, size);
    }

    Map<String,Object> detail(String id) {
        var result = sql.queryForList(ROW + TABLE + " WHERE event_id=:id", Map.of("id",id));
        if (result.isEmpty()) throw GatewayClient.error("GATEWAY_EVENT_NOT_FOUND", HttpStatus.NOT_FOUND);
        var event = result.getFirst();
        transitionValues(event);
        return event;
    }

    private void transitionValues(Map<String,Object> row) {
        String json = Objects.toString(row.get("transitions"), "[]");
        row.put("transitions", List.of("COOLDOWN_STARTED","COOLDOWN_ENDED","CIRCUIT_OPENED","CIRCUIT_RECOVERED")
                .stream().filter(name -> json.contains("\"" + name + "\"")).toList());
    }

    byte[] csv(Filter filter) {
        var rows = sql.queryForList("SELECT * FROM" + TABLE + filter.where
                + " ORDER BY completed_at DESC,event_id DESC LIMIT 5001", filter.arguments);
        if (rows.size() > 5000) throw GatewayClient.error("GATEWAY_EXPORT_LIMIT", HttpStatus.UNPROCESSABLE_ENTITY);
        var fields = List.of("event_id","completed_at","request_id","logical_id","call_id","kind","service","model","alias",
                "quota_group","attempt","outcome","http_status","input_tokens","output_tokens","provider_ms","queue_ms",
                "request_elapsed_ms","fallback_from","test_mode");
        var output = new StringBuilder(String.join(",",fields)).append("\r\n");
        for (var row : rows) {
            output.append(String.join(",", fields.stream().map(key -> csvCell(row.get(key))).toList())).append("\r\n");
        }
        return output.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    static String csvCell(Object value) {
        String text = Objects.toString(value, "");
        if (value instanceof String && !text.isEmpty() && "=+-@\t\r\n".indexOf(text.charAt(0)) >= 0) text = "'" + text;
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }

    void ingest(JsonNode entries) {
        var batch = new ArrayList<MapSqlParameterSource>();
        for (JsonNode row : entries) {
            var e = row.path("event");
            var args = new MapSqlParameterSource().addValue("id",row.path("id").asText())
                    .addValue("completedAt",Timestamp.from(Instant.ofEpochMilli(e.path("completedAt").asLong())));
            for (String key : List.of("requestId","logicalId","callId","kind","service","model","quotaModel",
                    "credential","group","outcome","fallbackFrom","testMode")) args.addValue(key, e.path(key).asText(null));
            for (String key : List.of("attempt","status","inputTokens","outputTokens","inflight"))
                args.addValue(key, e.path(key).isNumber() ? e.path(key).longValue() : null);
            for (String key : List.of("providerMs","queueMs","admissionMs","requestElapsedMs","cooldownSeconds"))
                args.addValue(key, e.path(key).isNumber() ? e.path(key).doubleValue() : null);
            var transition = e.path("transitions");
            args.addValue("transitions", transition.isArray() ? transition.toString() : "[]");
            batch.add(args);
        }
        if (!batch.isEmpty()) sql.batchUpdate("""
            INSERT INTO ops.ai_gateway_events(event_id,completed_at,request_id,logical_id,call_id,kind,service,model,quota_model,
                    alias,quota_group,attempt,outcome,http_status,input_tokens,output_tokens,provider_ms,queue_ms,admission_ms,
                    request_elapsed_ms,inflight,fallback_from,cooldown_seconds,test_mode,transitions)
            VALUES (:id,:completedAt,:requestId,:logicalId,:callId,:kind,:service,:model,:quotaModel,:credential,:group,
                    :attempt,:outcome,:status,:inputTokens,:outputTokens,:providerMs,:queueMs,:admissionMs,
                    :requestElapsedMs,:inflight,:fallbackFrom,:cooldownSeconds,:testMode,cast(:transitions as jsonb))
            ON CONFLICT (event_id) DO NOTHING
            """, batch.toArray(MapSqlParameterSource[]::new));
    }
}
