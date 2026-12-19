ALTER TABLE recruitment ADD COLUMN recruitment_type VARCHAR(16) NOT NULL DEFAULT 'PLANNED'
    CHECK (recruitment_type IN ('PLANNED','INSTANT'));
ALTER TABLE recruitment ADD COLUMN cancelled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE recruitment ADD COLUMN settlement_eligible BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE recruitment SET settlement_eligible=TRUE WHERE status='OPEN' AND response_deadline>clock_timestamp();
ALTER TABLE recruitment ALTER COLUMN settlement_eligible SET DEFAULT TRUE;
CREATE TABLE recruitment_success (
    source_id BIGINT PRIMARY KEY,
    group_id BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    recruitment_type VARCHAR(16) NOT NULL CHECK (recruitment_type IN ('PLANNED','INSTANT')),
    capacity INTEGER NOT NULL CHECK (capacity>=1),
    participating_count INTEGER NOT NULL CHECK(participating_count>=capacity),
    closed_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_recruitment_success_group_close ON recruitment_success(group_id,closed_at);
CREATE INDEX ix_instant_recruitment_active ON recruitment(group_id,response_deadline) WHERE recruitment_type='INSTANT' AND status='OPEN';
