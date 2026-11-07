SET LOCAL lock_timeout = '5s';

CREATE INDEX idx_group_messages_live_history
    ON core.group_messages (group_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;

CREATE INDEX idx_notifications_live_history
    ON core.notifications (user_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
