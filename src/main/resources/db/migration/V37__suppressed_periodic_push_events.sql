-- Suppress periodic Web Push events that became due while an account was
-- restricted, even after reinstatement, subscription rotation or a new scan.
-- Keep suppression independent of successful Web Push receipt records.
CREATE TABLE suppressed_push_event (
  user_id BIGINT NOT NULL REFERENCES user_account(id) ON DELETE CASCADE,
  event_key VARCHAR(160) NOT NULL,
  suppressed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,event_key)
);
CREATE INDEX ix_suppressed_push_event_age ON suppressed_push_event(suppressed_at);
