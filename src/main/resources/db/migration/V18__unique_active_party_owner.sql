-- At most one active owner per party; group-locked transfer guarantees continuity.
CREATE UNIQUE INDEX uk_group_active_owner ON group_member(group_id) WHERE active AND role='OWNER';
