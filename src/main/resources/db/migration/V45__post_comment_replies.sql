-- Existing comments remain top-level. Scope the parent reference to the same post and party.
ALTER TABLE post_comment ADD COLUMN parent_comment_id BIGINT;
ALTER TABLE post_comment ADD COLUMN deleted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE post_comment ADD CONSTRAINT uk_comment_parent_scope UNIQUE (id, post_id, group_id);
ALTER TABLE post_comment ADD CONSTRAINT fk_comment_parent_scope
    FOREIGN KEY (parent_comment_id, post_id, group_id)
    REFERENCES post_comment(id, post_id, group_id) ON DELETE CASCADE;
ALTER TABLE post_comment ADD CONSTRAINT ck_comment_parent_order CHECK (parent_comment_id IS NULL OR parent_comment_id < id);
ALTER TABLE post_comment ADD CONSTRAINT ck_comment_deleted_root CHECK (NOT deleted OR parent_comment_id IS NULL);
CREATE INDEX ix_comment_parent ON post_comment(parent_comment_id);
