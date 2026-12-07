-- Dedicated unfiltered index for the three-month board poll retention scan.
CREATE INDEX ix_board_poll_retention ON board_poll (closes_at, post_id);
