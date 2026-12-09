-- Keep minimal submission history after a resolved appeal ticket is purged.
-- The restriction row is removed automatically when its account is deleted.
ALTER TABLE service_account_restriction ADD COLUMN appealed_at TIMESTAMPTZ;

-- Protect an upgrade with pre-existing appeal tickets.
UPDATE service_account_restriction r
SET appealed_at = (
  SELECT MIN(t.created_at) FROM service_ticket t
  WHERE t.restriction_id=r.id AND t.category='APPEAL'
)
WHERE EXISTS (
  SELECT 1 FROM service_ticket t
  WHERE t.restriction_id=r.id AND t.category='APPEAL'
);
