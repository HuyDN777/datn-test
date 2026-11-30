package com.finance.finance;

import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.user.entity.User;

public final class SessionTestTokens {
    private SessionTestTokens() {}

    public static String issue(JwtTokenProvider jwt, TokenService sessions, User user) {
        return jwt.generateAccessToken(user, sessions.createRefreshToken(user, null, null).sessionId());
    }
}
