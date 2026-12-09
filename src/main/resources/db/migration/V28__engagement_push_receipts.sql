ALTER TABLE engagement_push_delivery ADD COLUMN sent_at TIMESTAMPTZ;
CREATE INDEX ix_engagement_push_sent ON engagement_push_delivery(sent_at)
  WHERE sent_at IS NOT NULL;
