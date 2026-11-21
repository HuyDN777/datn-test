package com.finance.finance.modules.analytics.client;

import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.modules.audit.context.AuditContext;
import com.finance.finance.modules.audit.context.AuditContextHolder;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.HttpStatusCodeException;

import java.net.SocketTimeoutException;
import java.util.Map;
import java.util.UUID;

/** Internal-only transport for AI 2-5. The browser never receives the service secret. */
@Component
@Slf4j
public class AiAnalyticsClient {
    private final RestClient client;
    private final String serviceSecret;

    public AiAnalyticsClient(@Value("${app.finai.service-url}") String serviceUrl,
                             @Value("${app.finai.service-secret}") String serviceSecret,
                             @Value("${app.analytics.connect-timeout-ms:3000}") int connectTimeoutMs,
                             @Value("${app.analytics.read-timeout-ms:35000}") int readTimeoutMs) {
        if (serviceSecret == null || serviceSecret.length() < 32) {
            throw new IllegalStateException("FINAI_SERVICE_SECRET must contain at least 32 characters");
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
        }
        this.serviceSecret = serviceSecret;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(connectTimeoutMs);
        factory.setReadTimeout(readTimeoutMs);
        this.client = RestClient.builder().baseUrl(serviceUrl).requestFactory(factory).build();
    }

    public Object get(String path, UUID userId, Map<String, ?> parameters) {
        long started = System.nanoTime();
        try {
            Object body = client.get().uri(builder -> {
                if (userId != null) {
                    builder.path(path).queryParam("user_id", userId);
                } else {
                    builder.path(path);
                }
                if (parameters != null) {
                    parameters.forEach(builder::queryParam);
                }
                return builder.build();
            }).header("X-FinAI-Service-Secret", serviceSecret)
                    .header("X-Request-Id", currentRequestId()).retrieve().body(Object.class);
            log.info("[AI_PROXY] path={}, network_total={}ms", path, elapsedMillis(started));
            return body;
        } catch (RestClientException error) {
            log.warn("[AI_PROXY] path={}, failed_after={}ms, error={}", path, elapsedMillis(started), error.getClass().getSimpleName());
            throw mapError(error);
        }
    }

    public Object post(String path, UUID userId, Map<String, Object> request) {
        long started = System.nanoTime();
        request.put("user_id", userId.toString());

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
