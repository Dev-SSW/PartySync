ALTER TABLE user_account ADD COLUMN erasure_identity UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE user_account ADD CONSTRAINT uk_user_erasure_identity UNIQUE (erasure_identity);

CREATE TABLE account_erasure_guard (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    stream_id UUID NOT NULL,
    applied_through BIGINT NOT NULL DEFAULT 0 CHECK (applied_through >= 0)
);

CREATE TABLE account_erasure_receipt (
    sequence BIGINT PRIMARY KEY CHECK (sequence > 0),
    account_identity UUID NOT NULL UNIQUE
);
