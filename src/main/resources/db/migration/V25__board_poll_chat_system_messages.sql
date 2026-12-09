-- Board poll announcements share the existing chat timeline/read cursor.
ALTER TABLE party_chat_message
  ADD COLUMN message_type VARCHAR(20) NOT NULL DEFAULT 'USER',
  ADD COLUMN target_post_id BIGINT;
ALTER TABLE party_chat_message
  ADD CONSTRAINT ck_party_chat_message_type CHECK (
    (message_type='USER' AND target_post_id IS NULL)
    OR (message_type='BOARD_POLL' AND target_post_id IS NOT NULL)
  );
CREATE UNIQUE INDEX uk_party_chat_board_poll ON party_chat_message(group_id,target_post_id)
  WHERE message_type='BOARD_POLL';
