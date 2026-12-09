-- A successful weekly Web Push must remain deduplicated even after the
-- representative party subscription is deleted (ON DELETE CASCADE).
-- No foreign key to subscription, group membership, or group is intentional.
CREATE TABLE weekly_push_receipt (
    receipt_key VARCHAR(220) PRIMARY KEY,
    delivered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_weekly_push_receipt_delivered ON weekly_push_receipt(delivered_at);

-- Preserve already delivered weekly pushes from V32 when upgrading an
-- existing installation. Historical jobs with no success are not receipts.
INSERT INTO weekly_push_receipt(receipt_key,delivered_at)
SELECT dedup_key,delivered_at
FROM engagement_push_delivery
WHERE kind='WEEKLY' AND dedup_key IS NOT NULL AND delivered_at IS NOT NULL
ON CONFLICT(receipt_key) DO NOTHING;
