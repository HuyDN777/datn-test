package com.finance.finance.modules.auth.exception;

public class RefreshTokenReuseException extends InvalidTokenException {
    public RefreshTokenReuseException() {
        super("Refresh token was reused. This session has been revoked.");
    }
}
