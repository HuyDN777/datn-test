-- Allow FAILED status on core.child_chores when parent marks a chore as failed (canRetry = false)
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'core.child_chores'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE core.child_chores DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE core.child_chores
    ADD CONSTRAINT child_chores_status_check
    CHECK (status IN ('ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'APPROVED', 'REJECTED', 'FAILED'));
