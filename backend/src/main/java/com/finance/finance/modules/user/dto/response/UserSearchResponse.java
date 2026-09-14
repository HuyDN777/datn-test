package com.finance.finance.modules.user.dto.response;

import java.util.UUID;

public record UserSearchResponse(UUID id, String email, String username, String fullName, String avatarUrl) {}
