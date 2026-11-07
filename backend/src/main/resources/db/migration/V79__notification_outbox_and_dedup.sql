SET LOCAL lock_timeout = '5s';

ALTER TABLE core.notifications
    ADD COLUMN dedup_key varchar(240),
    ADD COLUMN outbox_event_id uuid;

-- New nullable identity leaves existing notifications, including soft-deleted rows, intact.
CREATE UNIQUE INDEX uq_notifications_recipient_dedup
    ON core.notifications(user_id, dedup_key) WHERE dedup_key IS NOT NULL;

CREATE TABLE core.notification_outbox (
    id uuid PRIMARY KEY,
    event_type varchar(48) NOT NULL,
    aggregate_type varchar(40) NOT NULL,
    aggregate_id varchar(100) NOT NULL,
    actor_id uuid,
    occurred_at timestamptz NOT NULL,
    schema_version smallint NOT NULL CHECK (schema_version > 0),
    correlation_id varchar(100) NOT NULL,
    business_key varchar(240) NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    status varchar(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PROCESSING','DONE','DEAD')),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_at timestamptz,
    claimed_by uuid,
    claim_token uuid,
    lease_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at timestamptz,
    last_error_code varchar(48),
    UNIQUE(event_type, business_key)
);

CREATE INDEX idx_notification_outbox_due
    ON core.notification_outbox (next_attempt_at, id) WHERE status IN ('PENDING','PROCESSING');
CREATE INDEX idx_notification_outbox_retention
    ON core.notification_outbox (processed_at, id) WHERE status = 'DONE';
