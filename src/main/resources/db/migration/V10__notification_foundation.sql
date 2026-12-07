-- P1. Backward-compatible extension of existing notifications.
ALTER TABLE in_app_notification
  ADD COLUMN event_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN latest_event_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD CONSTRAINT ck_in_app_notification_event_count CHECK (event_count >= 1);

UPDATE in_app_notification SET latest_event_at = created_at;

ALTER TABLE in_app_notification
  DROP CONSTRAINT in_app_notification_type_check;
ALTER TABLE in_app_notification
  ADD CONSTRAINT ck_in_app_notification_type
  CHECK (type IN ('SCHEDULE','COMMENT','NOTICE','RECRUITMENT','BOARD_POLL','CHAT'));

CREATE INDEX ix_notification_latest
  ON in_app_notification(recipient_id,group_id,latest_event_at DESC,id DESC);

-- A per-member preference is independent of device-specific Web Push consent.
CREATE TABLE notification_push_preference (
  member_id BIGINT NOT NULL,
  group_id BIGINT NOT NULL,
  category VARCHAR(16) NOT NULL,
  enabled BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(member_id,category),
  FOREIGN KEY (member_id,group_id) REFERENCES group_member(id,group_id) ON DELETE CASCADE,
  CONSTRAINT ck_notification_push_category
    CHECK (category IN ('SCHEDULE','RECRUITMENT','BOARD_POLL','CHAT','COMMENT','NOTICE'))
);
CREATE INDEX ix_notification_push_pref_group
  ON notification_push_preference(group_id,member_id);

-- Rolling, per-device cooldown for schedule pushes across all actors of a party.
CREATE TABLE schedule_push_throttle (
  subscription_id BIGINT PRIMARY KEY REFERENCES push_subscription(id) ON DELETE CASCADE,
  next_allowed_at TIMESTAMPTZ NOT NULL
);

-- The delivery queue is a per-device notification digest, not a per-actor queue.
-- Keep the newest pending actor when migrating preexisting queued rows.
DELETE FROM push_delivery old_row
USING push_delivery recent
WHERE old_row.subscription_id=recent.subscription_id AND old_row.id<recent.id;

ALTER TABLE push_delivery DROP CONSTRAINT uk_push_delivery;
ALTER TABLE push_delivery ADD CONSTRAINT uk_push_delivery_subscription UNIQUE(subscription_id);
