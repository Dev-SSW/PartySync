-- Existing users are not marked as having accepted a policy they never saw.
ALTER TABLE user_account ADD COLUMN terms_accepted_version VARCHAR(40);
ALTER TABLE user_account ADD COLUMN age_declared_at TIMESTAMPTZ;
ALTER TABLE group_member ADD COLUMN terms_accepted_version VARCHAR(40);
ALTER TABLE group_member ADD COLUMN age_declared_at TIMESTAMPTZ;
