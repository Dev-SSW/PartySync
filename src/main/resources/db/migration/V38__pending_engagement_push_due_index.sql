-- Only unfinished, due Web Push rows need frequent ordered lookups.
-- Completed engagement receipts are retained for 400 days and must not bloat
-- the index scanned by an otherwise-idle dispatcher.
CREATE INDEX ix_engagement_push_pending_due
  ON engagement_push_delivery(due_at,id) WHERE sent_at IS NULL;
DROP INDEX ix_engagement_push_due;
