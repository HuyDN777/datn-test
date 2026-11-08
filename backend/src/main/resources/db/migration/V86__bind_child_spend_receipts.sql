ALTER TABLE core.child_spend_requests
    ADD COLUMN receipt_id UUID REFERENCES core.receipts(id) ON DELETE SET NULL;

CREATE INDEX idx_child_spend_receipt_id
    ON core.child_spend_requests (receipt_id)
    WHERE receipt_id IS NOT NULL;
