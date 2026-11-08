package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.admin.controller.SystemAuditAdminController;
import com.finance.finance.modules.admin.monitoring.ServiceHealthMonitor;
import com.finance.finance.modules.audit.service.SystemAuditViewerService;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;
import java.util.stream.StreamSupport;

@RestController
@RequestMapping("/api/v1/admin/ai-gateway")
@PreAuthorize("hasRole('ADMIN')")
@RequiredArgsConstructor
public class AdminGatewayController {
    private final GatewayMonitor monitor;
    private final GatewayHistory history;
    private final GatewayManagement management;
    private final GatewayAlerts alerts;
    private final GatewayLoadTests loads;
    private final GatewayClient gateway;
    private final ServiceHealthMonitor services;
    private final SystemAuditViewerService confirmation;
    private final UserRepository users;
    private final ObjectMapper mapper;
    @Value("${app.admin.username:}") private String superUsername;
    @Value("${app.admin.email:}") private String superEmail;

    public record Versioned(Long expectedVersion, JsonNode config) {}
    public record KeyPatch(Long expectedVersion, JsonNode metadata) {}
    public record KeyStatus(Long expectedVersion, Boolean enabled) {}
    public record QuotaPatch(Long expectedVersion, String model, JsonNode limits) {}
    public record Reset(Long expectedVersion) {}
    public record Rollback(Long expectedVersion, Long targetVersion) {}
    public record Acknowledge(List<UUID> ids) {}

    @ModelAttribute
    public void noStore(HttpServletResponse response) { response.setHeader("Cache-Control","no-store"); }

    @GetMapping("/overview")
    public Map<String,Object> overview(@RequestParam Map<String,String> query) {
        JsonNode snapshot = monitor.snapshot();
        var counts = new TreeMap<String,Long>();
        for (JsonNode key : snapshot.path("keys")) counts.merge(key.path("runtimeStatus").asText("UNKNOWN"),1L,Long::sum);
        return Map.of("gateway", snapshot,"serviceHealth", services.snapshot(),"keyStatusCounts",counts,
                "quotaGroupCount",StreamSupport.stream(snapshot.path("quotaGroups").spliterator(),false)
                        .map(node -> node.path("id").asText()).distinct().count(),
                "metrics",history.metrics(GatewayHistory.filter(query)),"ingestion",monitor.ingestion());
    }
    @GetMapping("/health")
    public Map<String,Object> health() { return Map.of("gateway",monitor.snapshot(),"serviceHealth",services.snapshot(),
            "ingestion",monitor.ingestion()); }
    @GetMapping("/metrics")
    public Map<String,Object> metrics(@RequestParam Map<String,String> query) {
        return Map.of("metrics",history.metrics(GatewayHistory.filter(query)), "ingestion",monitor.ingestion());
    }
    @GetMapping({"/metrics/timeseries","/quota/timeseries"})
    public List<Map<String,Object>> timeseries(@RequestParam Map<String,String> query) {
        return history.series(GatewayHistory.filter(query));
    }
    @GetMapping("/metrics/distribution")
    public List<Map<String,Object>> distribution(@RequestParam(defaultValue="alias") String dimension,
                                                 @RequestParam Map<String,String> query) {
        return history.distribution(GatewayHistory.filter(query),dimension);
    }
    @GetMapping("/keys")
    public List<Map<String,Object>> keys(@RequestParam Map<String,String> query) {
        var totals = new HashMap<Object,Map<String,Object>>();
        history.distribution(GatewayHistory.filter(query),"alias").forEach(row -> totals.put(row.get("dimension"),row));
        return StreamSupport.stream(monitor.snapshot().path("keys").spliterator(),false)
                .map(key -> Map.<String,Object>of("credential",key,"metrics",
                        totals.getOrDefault(key.path("id").asText(),Map.of()))).toList();
    }
    @GetMapping("/keys/{alias}")
    public Object key(@PathVariable String alias, @RequestParam Map<String,String> query) {
        return keys(query).stream().filter(row -> ((JsonNode)row.get("credential")).path("id").asText().equals(alias))
                .findFirst().orElseThrow(() -> GatewayClient.error("GATEWAY_KEY_NOT_FOUND",HttpStatus.NOT_FOUND));
    }
    @PatchMapping("/keys/{alias}")
    public ResponseEntity<GatewayManagement.Applied> keyPatch(@PathVariable String alias,@RequestBody KeyPatch request,
            Authentication auth,@RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        return change(request.expectedVersion(), sensitive(auth,unlock),"AI_GATEWAY_KEY_CHANGED",
                config -> management.withKey(config,alias,request.metadata()));
    }
    @PatchMapping("/keys/{alias}/status")
    public ResponseEntity<GatewayManagement.Applied> status(@PathVariable String alias,@RequestBody KeyStatus request,
            Authentication auth,@RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        if (request.enabled()==null) throw GatewayClient.error("INVALID_GATEWAY_CONFIGURATION",HttpStatus.UNPROCESSABLE_ENTITY);
        return change(request.expectedVersion(), sensitive(auth,unlock),"AI_GATEWAY_KEY_STATUS_CHANGED",
                config -> management.withKey(config,alias,mapper.createObjectNode().put("enabled",request.enabled())));
    }
    @PostMapping("/keys/{alias}/health-check")
    public JsonNode probe(@PathVariable String alias, Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        UUID actor = sensitive(auth,unlock);
        management.rateLimit(actor,"PROBE",10);
        return probe(actor,alias);
    }
    @PostMapping("/keys/health-check")
    public List<Map<String,Object>> probeAll(Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        UUID actor = sensitive(auth,unlock);
        management.rateLimit(actor,"PROBE",60);
        var snapshot = monitor.snapshot();
        if (snapshot.path("stale").asBoolean(true)) throw GatewayClient.error("AI_GATEWAY_UNAVAILABLE",HttpStatus.SERVICE_UNAVAILABLE);
        var results = new ArrayList<Map<String,Object>>();
        var restricted = new HashSet<String>();
        for (JsonNode key : snapshot.path("keys")) {
            String alias = key.path("id").asText(), group = key.path("quotaGroup").asText();
            if (results.size() == 5) break;
            if (!key.path("enabled").asBoolean() || restricted.contains(group)) {
                results.add(Map.of("alias",alias,"status","SKIPPED"));
                continue;
            }
            try {
                var result = probe(actor,alias);
                results.add(Map.of("alias",alias,"result",result));
                if (Set.of("rate","daily","billing").contains(result.path("category").asText())) restricted.add(group);
            } catch (BusinessException rejected) {
                results.add(Map.of("alias",alias,"errorCode",rejected.getErrorCode()));
            }
        }
        return results;
    }
    private JsonNode probe(UUID actor, String alias) {
        if (!alias.matches("[A-Za-z0-9_-]{1,80}")) throw GatewayClient.error("GATEWAY_KEY_NOT_FOUND",HttpStatus.NOT_FOUND);
        management.auditChange(actor,"AI_GATEWAY_KEY_HEALTH_CHECK",Map.of(),Map.of("alias",alias));
        return gateway.probe(alias,UUID.randomUUID().toString());
    }

    @GetMapping({"/quota/groups","/quota/usage"})
    public JsonNode quotas() { return monitor.snapshot().path("quotaGroups"); }
    @GetMapping("/quota/groups/{group}")
    public List<JsonNode> group(@PathVariable String group) {
        var scope = StreamSupport.stream(quotas().spliterator(),false).filter(row -> row.path("id").asText().equals(group)).toList();
        if (scope.isEmpty()) throw GatewayClient.error("GATEWAY_QUOTA_GROUP_NOT_FOUND",HttpStatus.NOT_FOUND);
        return scope;
    }
    @PatchMapping("/quota/groups/{group}")
    public ResponseEntity<GatewayManagement.Applied> quotaPatch(@PathVariable String group,@RequestBody QuotaPatch request,
            Authentication auth,@RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        return change(request.expectedVersion(), sensitive(auth,unlock),"AI_GATEWAY_QUOTA_CHANGED",
                config -> management.withQuota(config,group,Objects.toString(request.model(),""), request.limits()));
    }
    @GetMapping("/quota/changes")
    public List<GatewayManagement.Version> quotaChanges(@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size) {
        return management.quotaVersions(page,size);
    }

    @GetMapping("/alerts")
    public List<Map<String,Object>> alerts(@RequestParam(required=false) String type,@RequestParam(required=false) String status,
             @RequestParam(required=false) String severity,@RequestParam(required=false) Instant from,@RequestParam(required=false) Instant to,
             @RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size) {
        return alerts.list(type,status,severity,from,to,page,size);
    }
    @GetMapping("/alerts/summary")
    public Object alertSummary() { return alerts.summary(); }
    @GetMapping("/alerts/{id}")
    public Object alert(@PathVariable UUID id) { return alerts.one(id); }
    @PostMapping("/alerts/{id}/acknowledge")
    public Object acknowledge(@PathVariable UUID id,Authentication auth) {
        alerts.one(id);
        return Map.of("updated", alerts.acknowledge(actor(auth).getId(),List.of(id)));
    }
    @PostMapping("/alerts/acknowledge-batch")
    public Object acknowledgeBatch(@RequestBody Acknowledge body,Authentication auth) {
        return Map.of("updated", alerts.acknowledge(actor(auth).getId(),body.ids()));
    }

    @GetMapping("/history")
    public GatewayHistory.Page history(@RequestParam Map<String,String> query,@RequestParam(defaultValue="0") int page,
            @RequestParam(defaultValue="20") int size,@RequestParam(defaultValue="newest") String sort) {
        return history.page(GatewayHistory.filter(query),page,size,sort);
    }
    @GetMapping("/history/{id}")
    public Object event(@PathVariable String id) { return history.detail(id); }
    @GetMapping("/history/requests/{requestId}")
    public Object request(@PathVariable String requestId,@RequestParam Map<String,String> filters) {
        var query = new HashMap<>(filters);
        query.put("requestId",requestId);
        query.putIfAbsent("includeTests","true");
        query.putIfAbsent("window","30d");
        return history.page(GatewayHistory.filter(query),0,100,"oldest");
    }
    @GetMapping(value="/history/export",produces="text/csv")
    public ResponseEntity<byte[]> export(@RequestParam Map<String,String> query, Authentication auth) {
        management.rateLimit(actor(auth).getId(),"EXPORT",10);
        return ResponseEntity.ok().header("Content-Disposition","attachment; filename=ai-gateway-history.csv")
                .body(history.csv(GatewayHistory.filter(query)));
    }

    @GetMapping("/config")
    public Object config() {
        var snapshot = monitor.snapshot();
        var response = new LinkedHashMap<String,Object>();
        response.put("configuration",management.config(snapshot));
        response.put("runtime", snapshot.path("runtime"));
        response.put("hotReload",management.defaults().properties().stream().map(Map.Entry::getKey).sorted().toList());
        response.put("environmentManaged",List.of("credentialSecrets","quotaGroupMembership","providerQuotaCeilings",
                "queueSize","queueSeconds","providerTimeoutSeconds","visionTimeoutSeconds","requestDeadlineSeconds","maxAttempts","liveLoadTestEnabled"));
        response.put("readOnly",List.of("algorithm","retryAfter","circuitFailureThreshold","halfOpenProbeLimit"));
        return response;
    }
    @GetMapping("/config/defaults")
    public JsonNode configDefaults() { return management.defaults(); }
    @PostMapping("/config/validate")
    public JsonNode validate(@RequestBody JsonNode request,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        sensitive(auth,unlock);
        return management.validate(request);
    }
    @PatchMapping("/config")
    public ResponseEntity<GatewayManagement.Applied> configPatch(@RequestBody Versioned request,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        return change(request.expectedVersion(),sensitive(auth,unlock),"AI_GATEWAY_CONFIG_CHANGED",ignored -> request.config());
    }
    @PostMapping("/config/reset")
    public ResponseEntity<GatewayManagement.Applied> reset(@RequestBody Reset request,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        return change(request.expectedVersion(),sensitive(auth,unlock),"AI_GATEWAY_CONFIG_RESET",ignored -> management.defaults());
    }
    @GetMapping("/config/versions")
    public Object versions(@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size) {
        return management.versions(page,size);
    }
    @PostMapping("/config/rollback")
    public ResponseEntity<GatewayManagement.Applied> rollback(@RequestBody Rollback request,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        if (request.targetVersion()==null || request.targetVersion()<0)
            throw GatewayClient.error("INVALID_GATEWAY_CONFIGURATION",HttpStatus.UNPROCESSABLE_ENTITY);
        return change(request.expectedVersion(),sensitive(auth,unlock),"AI_GATEWAY_CONFIG_ROLLBACK",
                ignored -> management.version(request.targetVersion()).config());
    }
    private ResponseEntity<GatewayManagement.Applied> change(Long version,UUID actor,String type,
            java.util.function.UnaryOperator<JsonNode> update) {
        if (version==null || version<0) throw GatewayClient.error("GATEWAY_VERSION_REQUIRED",HttpStatus.BAD_REQUEST);
        var result = management.apply(management.change(version,actor,type,update));
        monitor.invalidate();
        return ResponseEntity.status("APPLIED".equals(result.status()) ? HttpStatus.OK : HttpStatus.ACCEPTED).body(result);
    }

    @PostMapping("/load-tests")
    public ResponseEntity<Map<String,Object>> run(@RequestBody GatewayLoadTests.Spec request,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        UUID id = "LIVE".equals(request.mode()) ? sensitive(auth,unlock) : actor(auth).getId();
        management.rateLimit(id,"LOAD_TEST",30);
        return ResponseEntity.accepted().body(Map.of("id",loads.create(id,request),"status","QUEUED"));
    }
    @GetMapping("/load-tests")
    public Object runs(@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size) { return loads.list(page,size); }
    @GetMapping("/load-tests/{id}")
    public Object run(@PathVariable UUID id) { return loads.one(id); }
    @PostMapping("/load-tests/{id}/cancel")
    public Object cancel(@PathVariable UUID id,Authentication auth,
            @RequestHeader(name=SystemAuditAdminController.HEADER_UNLOCK_TOKEN,required=false) String unlock) {
        UUID actor = "LIVE".equals(loads.one(id).mode()) ? sensitive(auth,unlock) : actor(auth).getId();
        return loads.cancel(id,actor);
    }

    static User actor(Authentication auth) {
        if (auth != null && auth.getPrincipal() instanceof User user) return user;
        throw GatewayClient.error("UNAUTHORIZED",HttpStatus.UNAUTHORIZED);
    }
    private UUID sensitive(Authentication auth, String unlock) {
        User user = actor(auth);
        boolean hasConfiguredSuperAdmin = !superUsername.isBlank() && !superEmail.isBlank();
        if (hasConfiguredSuperAdmin && (!superEmail.equalsIgnoreCase(user.getEmail())
                || users.findByUsername(superUsername).filter(candidate -> candidate.getId().equals(user.getId())).isEmpty())) {
            throw new BusinessException("Gateway operation requires the configured super administrator",
                    "GATEWAY_SUPER_ADMIN_REQUIRED", HttpStatus.FORBIDDEN);
        }
        confirmation.verifyUnlockToken(user.getId(), unlock);
        return user.getId();
    }
}
