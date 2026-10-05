package com.finance.finance.modules.auth.dto.response;

import java.time.Instant;
import java.util.UUID;

public record ActiveSessionResponse(UUID id, String deviceId, String deviceName,
                                    Instant createdAt, Instant expiresAt, boolean current) {}
