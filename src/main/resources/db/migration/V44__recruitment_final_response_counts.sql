-- Freeze only anonymous aggregates; member responses still follow account deletion policy.
ALTER TABLE recruitment ADD COLUMN final_participating_count INTEGER CHECK (final_participating_count>=0);
ALTER TABLE recruitment ADD COLUMN final_declined_count INTEGER CHECK (final_declined_count>=0);
ALTER TABLE recruitment ADD COLUMN final_undecided_count INTEGER CHECK (final_undecided_count>=0);
-- Preserve known successful counts from V41 without fabricating other historical responses.
UPDATE recruitment r SET final_participating_count=s.participating_count
FROM recruitment_success s WHERE s.source_id=r.id;

-- Prior builds could permanently block a connection after an oversized 429.
UPDATE discord_connection SET blocked_until=now()+interval '24 hours' WHERE blocked_until='infinity';
