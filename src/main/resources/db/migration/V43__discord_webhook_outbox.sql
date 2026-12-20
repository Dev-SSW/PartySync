CREATE TABLE discord_connection (
    group_id BIGINT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
    generation UUID NOT NULL,
    encrypted_url BYTEA NOT NULL,
    planned_enabled BOOLEAN NOT NULL,
    instant_enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    blocked_until TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One durable message mapping per source; source_id=0 is the owner-requested test.
-- Do not cascade on recruitment deletion: an existing Discord message must be updated.
CREATE TABLE discord_delivery (
    group_id BIGINT NOT NULL REFERENCES discord_connection(group_id) ON DELETE CASCADE,
    source_id BIGINT NOT NULL CHECK(source_id>=0),
    generation UUID NOT NULL,
    kind VARCHAR(16) NOT NULL CHECK(kind IN ('PLANNED','INSTANT','TEST')),
    title VARCHAR(200) NOT NULL,
    starts_at TIMESTAMPTZ,
    deadline TIMESTAMPTZ,
    capacity INTEGER NOT NULL,
    participants INTEGER NOT NULL,
    meeting_status VARCHAR(16) NOT NULL,
    desired_version BIGINT NOT NULL DEFAULT 1,
    sent_version BIGINT NOT NULL DEFAULT 0,
    message_id VARCHAR(20),
    state VARCHAR(16) NOT NULL DEFAULT 'PENDING'
      CHECK(state IN ('PENDING','LEASED','IDLE','FAILED','AMBIGUOUS')),
    attempts INTEGER NOT NULL DEFAULT 0,
    due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease_token UUID,
    lease_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(group_id, source_id)
);
CREATE INDEX ix_discord_delivery_due ON discord_delivery(due_at) WHERE state='PENDING';
CREATE INDEX ix_discord_delivery_lease ON discord_delivery(lease_until) WHERE state='LEASED';
