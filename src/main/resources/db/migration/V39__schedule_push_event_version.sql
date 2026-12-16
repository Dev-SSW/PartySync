-- A pending queue row can be reused by a new change during provider I/O.
-- Zero preserves the legacy tag for existing pending rows. New committed
-- changes advance the generation while retries/leases leave it unchanged.
ALTER TABLE push_delivery
  ADD COLUMN event_version BIGINT NOT NULL DEFAULT 0
  CHECK (event_version >= 0);
