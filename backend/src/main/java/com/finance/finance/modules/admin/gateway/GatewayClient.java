package com.finance.finance.modules.admin.gateway;

import tools.jackson.databind.JsonNode;
import com.finance.finance.common.exception.BusinessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Component
class GatewayClient {
    private final RestClient client;
    private final RestClient probes;

    GatewayClient(@Value("${app.finai.service-url}") String url,
                  @Value("${app.finai.service-secret}") String secret) {
        client = client(url, secret, 2500);
        probes = client(url, secret, 9000);
    }

    private RestClient client(String url, String secret, int readTimeout) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(1000);
        factory.setReadTimeout(readTimeout);
        return RestClient.builder().baseUrl(url + "/api/internal/ai-gateway")
                .defaultHeader("X-FinAI-Service-Secret", secret).requestFactory(factory).build();
    }

    JsonNode snapshot() { return json(() -> client.get().uri("/snapshot").retrieve().body(JsonNode.class)); }
    JsonNode events(String cursor) {
        return json(() -> client.get().uri(uri -> uri.path("/events").queryParam("after", cursor)
                .queryParam("limit", 500).build()).retrieve().body(JsonNode.class));
    }
    JsonNode validate(JsonNode config) {
        return json(() -> client.post().uri("/policy/validate").body(config).retrieve().body(JsonNode.class));
    }
    long apply(long version, JsonNode config) {
        return json(() -> client.put().uri("/policy/{version}", version).body(config)
                .retrieve().body(JsonNode.class)).path("effectiveVersion").asLong(-1);
    }
    JsonNode probe(String alias, String requestId) {
        return json(() -> probes.post().uri(uri -> uri.path("/probe").queryParam("alias", alias)
                .queryParam("requestId", requestId).build()).retrieve().body(JsonNode.class));
    }
    JsonNode loadProbe(String mode, String requestId) {
        return json(() -> probes.post().uri(uri -> uri.path("/load-probe").queryParam("mode", mode)
                .queryParam("requestId", requestId).build()).retrieve().body(JsonNode.class));
    }

    private JsonNode json(java.util.function.Supplier<JsonNode> operation) {
        try {
            var result = operation.get();
            if (result != null) return result;
        } catch (RestClientResponseException error) {
            switch (error.getStatusCode().value()) {
                case 422 -> throw error("INVALID_GATEWAY_CONFIGURATION", HttpStatus.UNPROCESSABLE_ENTITY);
                case 404 -> throw error("GATEWAY_KEY_NOT_FOUND", HttpStatus.NOT_FOUND);
                case 409 -> throw error("LIVE_LOAD_TEST_QUOTA_UNVERIFIED", HttpStatus.CONFLICT);
                case 429 -> throw new BusinessException("Gateway operation rate limited",
                        "GATEWAY_RATE_LIMITED", HttpStatus.TOO_MANY_REQUESTS, 60);
                default -> throw error("AI_GATEWAY_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
            }
        } catch (RestClientException ignored) {
            // Never put an internal URL, response body or authorization header in an external error.
        }
        throw error("AI_GATEWAY_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
    }

    static BusinessException error(String code, HttpStatus status) {
        return new BusinessException(code.replace('_', ' '), code, status);
    }
}
