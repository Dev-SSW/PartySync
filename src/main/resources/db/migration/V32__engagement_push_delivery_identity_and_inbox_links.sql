-- Track actual successful Web Push sends separately from cancelled/completed jobs.
ALTER TABLE engagement_push_delivery ADD COLUMN delivered_at TIMESTAMPTZ;

-- The account/device/week identity must remain unchanged when the representative
-- party changes. Existing per-subscription uniqueness remains as a second guard.
ALTER TABLE engagement_push_delivery ADD COLUMN dedup_key VARCHAR(220);
CREATE UNIQUE INDEX uk_engagement_push_dedup_key ON engagement_push_delivery(dedup_key)
  WHERE dedup_key IS NOT NULL;

-- Each notice/comment digest references only the inbox items that triggered it.
CREATE TABLE engagement_push_inbox_item (
    delivery_id BIGINT NOT NULL REFERENCES engagement_push_delivery(id) ON DELETE CASCADE,
    notification_id BIGINT NOT NULL REFERENCES in_app_notification(id) ON DELETE CASCADE,
    PRIMARY KEY (delivery_id,notification_id)
);
CREATE INDEX ix_engagement_push_inbox_notification
  ON engagement_push_inbox_item(notification_id);
