CREATE TABLE ops.ai_gateway_state (
    id smallint PRIMARY KEY CHECK (id = 1),
    stream_cursor varchar(40) NOT NULL DEFAULT '0-0',
    ingested_at timestamptz
);
INSERT INTO ops.ai_gateway_state(id) VALUES (1);

CREATE TABLE ops.ai_gateway_events (
    event_id varchar(40) PRIMARY KEY,
    completed_at timestamptz NOT NULL,
    request_id varchar(64) NOT NULL,
    logical_id varchar(64) NOT NULL,
    call_id varchar(64) NOT NULL,
    kind varchar(24) NOT NULL CHECK (kind IN ('PROVIDER_ATTEMPT', 'ADMISSION_REJECTED')),
    service varchar(28) NOT NULL CHECK (service IN ('FINAI','OCR_GEMINI_FALLBACK','HEALTH_CHECK','LOAD_TEST')),
    model varchar(80) NOT NULL,
    quota_model varchar(80) NOT NULL,
    alias varchar(80),
    quota_group varchar(80),
    attempt smallint NOT NULL CHECK (attempt BETWEEN 1 AND 3),
    outcome varchar(24) NOT NULL,
    http_status smallint,
    input_tokens bigint,
    output_tokens bigint,
    provider_ms double precision,
    queue_ms double precision,
    admission_ms double precision,
    request_elapsed_ms double precision,
    inflight integer,
    fallback_from varchar(80),
    cooldown_seconds double precision,
    transitions jsonb NOT NULL DEFAULT '[]'::jsonb,
    test_mode varchar(8)
);
CREATE INDEX ai_gateway_events_recent ON ops.ai_gateway_events(completed_at DESC, event_id DESC);
CREATE INDEX ai_gateway_events_request ON ops.ai_gateway_events(request_id, completed_at, event_id);
CREATE INDEX ai_gateway_events_logical ON ops.ai_gateway_events(logical_id, completed_at, event_id);
CREATE INDEX ai_gateway_events_scope ON ops.ai_gateway_events(quota_group, model, completed_at DESC);
CREATE INDEX ai_gateway_events_alias ON ops.ai_gateway_events(alias, completed_at DESC);

CREATE TABLE ops.ai_gateway_config_versions (
    version bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    config jsonb NOT NULL,
    actor_id uuid NOT NULL,
    change_type varchar(30) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ops.ai_gateway_alerts (
    id uuid PRIMARY KEY,
    fingerprint varchar(240) NOT NULL,
    type varchar(40) NOT NULL,
    severity varchar(12) NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
    quota_group varchar(80),
    alias varchar(80),
    service varchar(28),
    metric_value double precision,
    threshold double precision,
    first_detected_at timestamptz NOT NULL DEFAULT now(),
    last_detected_at timestamptz NOT NULL DEFAULT now(),
    occurrences integer NOT NULL DEFAULT 1,
    acknowledged_by uuid,
    acknowledged_at timestamptz,
    resolved_at timestamptz
);
CREATE UNIQUE INDEX ai_gateway_alerts_open ON ops.ai_gateway_alerts(fingerprint) WHERE resolved_at IS NULL;
CREATE INDEX ai_gateway_alerts_recent ON ops.ai_gateway_alerts(last_detected_at DESC, id);

CREATE TABLE ops.ai_gateway_load_tests (
    id uuid PRIMARY KEY,
    actor_id uuid NOT NULL,
    mode varchar(8) NOT NULL CHECK (mode IN ('MOCK','LIVE')),
    service varchar(28) NOT NULL,
    status varchar(16) NOT NULL CHECK (status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED')),
    config jsonb NOT NULL,
    processed integer NOT NULL DEFAULT 0,
    result jsonb,
    reason varchar(80),
    cancel_requested boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz
);
CREATE UNIQUE INDEX ai_gateway_load_tests_one_active ON ops.ai_gateway_load_tests((1))
    WHERE status IN ('QUEUED','RUNNING');
CREATE INDEX ai_gateway_load_tests_recent ON ops.ai_gateway_load_tests(created_at DESC);

CREATE TABLE ops.ai_gateway_rate_limits (
    actor_id uuid NOT NULL,
    operation varchar(24) NOT NULL,
    next_at timestamptz NOT NULL,
    PRIMARY KEY (actor_id, operation)
);
