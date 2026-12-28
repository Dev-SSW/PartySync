ALTER TABLE discord_delivery ADD COLUMN retryable_failure BOOLEAN NOT NULL DEFAULT FALSE;
