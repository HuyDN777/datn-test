ALTER TABLE core.receipts
    ADD COLUMN IF NOT EXISTS is_processed BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE core.receipts
SET is_processed = TRUE
WHERE transaction_id IS NOT NULL;
