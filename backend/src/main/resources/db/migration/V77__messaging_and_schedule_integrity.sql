DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM core.schedule_occurrences
        GROUP BY schedule_id, scheduled_date HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate schedule occurrences require financial review before applying V77';
    END IF;
END $$;

ALTER TABLE core.schedule_occurrences
    ADD CONSTRAINT uq_schedule_occurrence_date UNIQUE (schedule_id, scheduled_date);

ALTER TABLE core.group_messages
    ADD COLUMN client_message_key varchar(128),
    ADD COLUMN client_payload_hash varchar(64);

CREATE UNIQUE INDEX uq_group_message_client_key
    ON core.group_messages (group_id, sender_id, client_message_key)
    WHERE client_message_key IS NOT NULL;
