ALTER TABLE engagement_push_delivery
  DROP CONSTRAINT engagement_push_delivery_subscription_id_fkey,
  DROP CONSTRAINT engagement_push_delivery_member_id_fkey,
  DROP CONSTRAINT engagement_push_delivery_group_id_fkey,
  ALTER COLUMN subscription_id DROP NOT NULL,
  ALTER COLUMN member_id DROP NOT NULL,
  ALTER COLUMN group_id DROP NOT NULL,
  ADD FOREIGN KEY (subscription_id) REFERENCES push_subscription(id) ON DELETE SET NULL,
  ADD FOREIGN KEY (member_id) REFERENCES group_member(id) ON DELETE SET NULL,
  ADD FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE SET NULL;

-- A pending weekly digest can use a different subscription for the same account and device.
-- Other jobs remain bound to their original subscription, member and party.
CREATE FUNCTION delete_unlinked_engagement_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM engagement_push_delivery WHERE id=NEW.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER delete_unlinked_engagement_delivery
AFTER UPDATE OF subscription_id, member_id, group_id ON engagement_push_delivery
FOR EACH ROW WHEN (
  (NEW.subscription_id IS NULL OR NEW.member_id IS NULL OR NEW.group_id IS NULL)
  AND NOT (NEW.kind='WEEKLY' AND NEW.sent_at IS NULL AND NEW.dedup_key IS NOT NULL)
)
EXECUTE FUNCTION delete_unlinked_engagement_delivery();
