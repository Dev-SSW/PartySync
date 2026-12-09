-- Start an explicit 180-day grace period for existing guests whose historical activity is unknown.
ALTER TABLE group_member ADD COLUMN last_user_activity_at TIMESTAMPTZ;
UPDATE group_member SET last_user_activity_at=now() WHERE active AND user_id IS NULL;
CREATE INDEX ix_guest_last_activity ON group_member(last_user_activity_at,id)
  WHERE active AND user_id IS NULL AND role='MEMBER';
