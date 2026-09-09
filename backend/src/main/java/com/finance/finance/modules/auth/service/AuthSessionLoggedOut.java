package com.finance.finance.modules.auth.service;

import java.util.UUID;

public record AuthSessionLoggedOut(UUID userId, UUID sessionId) {}
