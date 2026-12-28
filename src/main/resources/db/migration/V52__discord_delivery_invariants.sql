ALTER TABLE discord_delivery
    ADD CONSTRAINT ck_discord_delivery_versions
        CHECK (desired_version >= 1 AND sent_version BETWEEN 0 AND desired_version),
    ADD CONSTRAINT ck_discord_delivery_attempts CHECK (attempts >= 0),
    ADD CONSTRAINT ck_discord_delivery_lease CHECK (
        (state = 'LEASED' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
        OR (state <> 'LEASED' AND lease_token IS NULL AND lease_until IS NULL)
    );
