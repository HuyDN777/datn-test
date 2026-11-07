SET LOCAL lock_timeout = '5s';

-- Ephemeral commit signals. The application reads business data through the existing REST APIs.
CREATE FUNCTION core.realtime_signal(event_type text, scope_id uuid, resource_id uuid, recipient_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF scope_id IS NOT NULL AND pg_notification_queue_usage() < 0.01 THEN
        PERFORM pg_notify('finora_realtime_v1', concat_ws('|', event_type, scope_id,
            coalesce(resource_id::text, ''), coalesce(recipient_id::text, '')));
    END IF;
END
$$;

CREATE FUNCTION core.realtime_message_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM core.realtime_signal('MESSAGE_CREATED', NEW.group_id, NEW.id);
    ELSIF TG_OP = 'DELETE' THEN
        IF OLD.deleted_at IS NULL THEN
            PERFORM core.realtime_signal('MESSAGE_DELETED', OLD.group_id, OLD.id);
        END IF;
    ELSIF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.deleted_at IS NOT NULL THEN
        PERFORM core.realtime_signal('MESSAGE_DELETED', NEW.group_id, NEW.id);
    ELSIF NEW.is_recalled IS DISTINCT FROM OLD.is_recalled AND NEW.is_recalled THEN
        PERFORM core.realtime_signal('MESSAGE_RECALLED', NEW.group_id, NEW.id);
    ELSIF ROW(NEW.content, NEW.mentioned_user_ids) IS DISTINCT FROM ROW(OLD.content, OLD.mentioned_user_ids) THEN
        PERFORM core.realtime_signal('MESSAGE_UPDATED', NEW.group_id, NEW.id);
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_message_changed AFTER INSERT OR UPDATE OR DELETE ON core.group_messages
FOR EACH ROW EXECUTE FUNCTION core.realtime_message_changed();

CREATE FUNCTION core.realtime_reaction_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE message_id uuid;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.reaction IS NOT DISTINCT FROM OLD.reaction THEN RETURN NULL; END IF;
    message_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.message_id ELSE NEW.message_id END;
    PERFORM core.realtime_signal('REACTION_UPDATED', m.group_id, m.id)
    FROM core.group_messages m WHERE m.id = message_id AND m.deleted_at IS NULL;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_reaction_changed AFTER INSERT OR UPDATE OR DELETE ON core.group_message_reactions
FOR EACH ROW EXECUTE FUNCTION core.realtime_reaction_changed();

CREATE FUNCTION core.realtime_receipts_created() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM core.realtime_signal('CHAT_READ_UPDATED', r.group_id, NULL)
    FROM (SELECT DISTINCT m.group_id FROM added_reads a
          JOIN core.group_messages m ON m.id = a.message_id AND m.sender_id <> a.user_id) r;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_receipts_created AFTER INSERT ON core.group_message_reads
REFERENCING NEW TABLE AS added_reads FOR EACH STATEMENT EXECUTE FUNCTION core.realtime_receipts_created();

CREATE FUNCTION core.realtime_membership_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM core.realtime_signal('GROUP_ACCESS_REVOKED', OLD.group_id, NULL, OLD.user_id);
        PERFORM core.realtime_signal('GROUP_MEMBERSHIP_UPDATED', OLD.group_id, NULL);
    ELSIF TG_OP = 'INSERT' OR ROW(NEW.role, NEW.can_view_family_expenses, NEW.is_child_profile)
                            IS DISTINCT FROM ROW(OLD.role, OLD.can_view_family_expenses, OLD.is_child_profile) THEN
        PERFORM core.realtime_signal('GROUP_MEMBERSHIP_UPDATED', NEW.group_id, NULL);
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_membership_changed AFTER INSERT OR UPDATE OR DELETE ON core.group_members
FOR EACH ROW EXECUTE FUNCTION core.realtime_membership_changed();

CREATE FUNCTION core.realtime_group_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.deleted_at IS NOT NULL THEN
        PERFORM core.realtime_signal('GROUP_ACCESS_REVOKED', NEW.id, NULL, member.user_id)
        FROM core.group_members member WHERE member.group_id = NEW.id;
    ELSIF ROW(NEW.status, NEW.name, NEW.avatar_key) IS DISTINCT FROM ROW(OLD.status, OLD.name, OLD.avatar_key) THEN
        PERFORM core.realtime_signal('GROUP_MEMBERSHIP_UPDATED', NEW.id, NULL);
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_group_changed AFTER UPDATE OF deleted_at, status, name, avatar_key ON core.groups
FOR EACH ROW EXECUTE FUNCTION core.realtime_group_changed();

CREATE FUNCTION core.realtime_notification_created() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM core.realtime_signal(events.event_type, events.user_id, events.resource_id)
    FROM (
        WITH heavy AS MATERIALIZED (
            SELECT user_id FROM new_notifications WHERE deleted_at IS NULL
            GROUP BY user_id HAVING count(*) > 32
        )
        SELECT 'NOTIFICATION_BULK_UPDATED'::text AS event_type, h.user_id, NULL::uuid AS resource_id FROM heavy h
        UNION ALL
        SELECT 'NOTIFICATION_CREATED', n.user_id, n.id
        FROM new_notifications n LEFT JOIN heavy h ON h.user_id = n.user_id
        WHERE n.deleted_at IS NULL AND h.user_id IS NULL
    ) events;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_notification_created AFTER INSERT ON core.notifications
REFERENCING NEW TABLE AS new_notifications FOR EACH STATEMENT EXECUTE FUNCTION core.realtime_notification_created();

CREATE FUNCTION core.realtime_notification_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM core.realtime_signal(
        CASE WHEN count(*) > 1 OR current_setting('finora.realtime_bulk', true) = 'on'
            THEN 'NOTIFICATION_BULK_UPDATED'
            WHEN bool_or(n.deleted_at IS DISTINCT FROM o.deleted_at) THEN 'NOTIFICATION_DELETED'
            WHEN bool_or(n.is_read IS DISTINCT FROM o.is_read) THEN 'NOTIFICATION_READ_UPDATED'
            ELSE 'NOTIFICATION_BULK_UPDATED' END,
        n.user_id,
        CASE WHEN count(*) = 1 AND current_setting('finora.realtime_bulk', true) IS DISTINCT FROM 'on'
             THEN min(n.id::text)::uuid END)
    FROM changed_notifications n JOIN prior_notifications o USING (id)
    WHERE ROW(n.deleted_at, n.is_read, n.title, n.body, n.data)
        IS DISTINCT FROM ROW(o.deleted_at, o.is_read, o.title, o.body, o.data)
    GROUP BY n.user_id;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_notification_changed AFTER UPDATE ON core.notifications
REFERENCING OLD TABLE AS prior_notifications NEW TABLE AS changed_notifications
FOR EACH STATEMENT EXECUTE FUNCTION core.realtime_notification_changed();

CREATE FUNCTION core.realtime_notification_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM core.realtime_signal(CASE WHEN count(*) = 1 THEN 'NOTIFICATION_DELETED'
                                    ELSE 'NOTIFICATION_BULK_UPDATED' END,
        user_id, CASE WHEN count(*) = 1 THEN min(id::text)::uuid END)
    FROM removed_notifications WHERE deleted_at IS NULL GROUP BY user_id;
    RETURN NULL;
END
$$;

CREATE TRIGGER realtime_notification_removed AFTER DELETE ON core.notifications
REFERENCING OLD TABLE AS removed_notifications FOR EACH STATEMENT EXECUTE FUNCTION core.realtime_notification_removed();
