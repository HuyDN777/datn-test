ALTER TABLE core.refresh_tokens ADD COLUMN session_id UUID;

WITH RECURSIVE chains AS (
    SELECT rt.id, rt.user_id, rt.replaced_by_id, rt.id AS session_id
    FROM core.refresh_tokens rt
    WHERE NOT EXISTS (
        SELECT 1 FROM core.refresh_tokens previous
        WHERE previous.replaced_by_id = rt.id AND previous.user_id = rt.user_id
    )
    UNION ALL
    SELECT next.id, next.user_id, next.replaced_by_id, chains.session_id
    FROM chains
    JOIN core.refresh_tokens next ON next.id = chains.replaced_by_id AND next.user_id = chains.user_id
), assignments AS (
    SELECT DISTINCT ON (id) id, session_id FROM chains ORDER BY id, session_id
)
UPDATE core.refresh_tokens rt SET session_id = assignments.session_id
FROM assignments WHERE assignments.id = rt.id;

UPDATE core.refresh_tokens SET session_id = id WHERE session_id IS NULL;
ALTER TABLE core.refresh_tokens ALTER COLUMN session_id SET NOT NULL;

CREATE INDEX ix_refresh_tokens_active_session
    ON core.refresh_tokens (session_id, user_id, expires_at) WHERE NOT revoked;
