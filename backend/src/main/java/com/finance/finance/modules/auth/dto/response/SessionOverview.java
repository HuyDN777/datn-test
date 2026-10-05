package com.finance.finance.modules.auth.dto.response;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record SessionOverview(List<ActiveSessionResponse> devices, List<EndedSession> history) {
    public record EndedSession(UUID id, String deviceName, Instant endedAt, Status status) {}
    public enum Status { LOGGED_OUT, EXPIRED }
}
