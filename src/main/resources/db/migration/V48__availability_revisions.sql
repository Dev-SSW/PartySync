CREATE TABLE availability_revision (
    group_member_id BIGINT NOT NULL REFERENCES group_member(id) ON DELETE CASCADE,
    target_date DATE,
    revision BIGINT NOT NULL CHECK (revision > 0),
    UNIQUE NULLS NOT DISTINCT (group_member_id, target_date)
);
