ALTER TABLE core.auth_tokens ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE core.auth_tokens DROP CONSTRAINT auth_tokens_token_type_check;
ALTER TABLE core.auth_tokens ADD CONSTRAINT auth_tokens_token_type_check
    CHECK (token_type IN ('VERIFY_EMAIL', 'RESET_PASSWORD', 'PASSWORD_RESET', 'EMAIL_VERIFICATION', 'MFA_SETUP', 'MFA_LOGIN'));

-- Historic six-digit codes combined password recovery and login MFA.
UPDATE core.auth_tokens SET used = TRUE, used_at = now()
WHERE token_type = 'PASSWORD_RESET' AND NOT used AND token ~ '^[0-9]{6}$';

CREATE INDEX ix_auth_tokens_user_type_created
    ON core.auth_tokens (user_id, token_type, created_at DESC);
