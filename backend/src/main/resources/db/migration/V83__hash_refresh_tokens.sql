ALTER TABLE core.refresh_tokens RENAME COLUMN token TO token_hash;

ALTER TABLE core.refresh_tokens
    ALTER COLUMN token_hash TYPE VARCHAR(64)
    USING encode(sha256(convert_to(token_hash, 'UTF8')), 'hex');
