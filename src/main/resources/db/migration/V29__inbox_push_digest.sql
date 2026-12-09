-- Group repetitive inbox events into ten-minute Web Push digests.
ALTER TABLE engagement_push_delivery DROP CONSTRAINT ck_engagement_push_kind;
ALTER TABLE engagement_push_delivery ADD CONSTRAINT ck_engagement_push_kind
  CHECK (kind IN ('START','UNANSWERED_1','UNANSWERED_2','WEEKLY','NOTICE','COMMENT','POLL_CLOSED'));
ALTER TABLE engagement_push_delivery
  ADD COLUMN event_count INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT ck_engagement_push_count CHECK(event_count>=1);
