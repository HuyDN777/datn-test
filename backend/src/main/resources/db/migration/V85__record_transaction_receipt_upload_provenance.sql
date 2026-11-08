ALTER TABLE core.transactions
    ADD COLUMN uploaded_receipt_path TEXT;

CREATE UNIQUE INDEX idx_transactions_uploaded_receipt_path
    ON core.transactions (uploaded_receipt_path)
    WHERE uploaded_receipt_path IS NOT NULL;

CREATE INDEX idx_receipts_image_url_user_id
    ON core.receipts (image_url, user_id)
    WHERE image_url IS NOT NULL;
