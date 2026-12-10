-- Preserve legacy insertion order, then persist explicit shared playlist positions.
ALTER TABLE jukebox_playlist
  ADD COLUMN order_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE jukebox_track
  ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY playlist_id ORDER BY id)-1 AS desired_position
  FROM jukebox_track
)
UPDATE jukebox_track t
SET position=ranked.desired_position
FROM ranked WHERE ranked.id=t.id;
CREATE INDEX ix_jukebox_track_position ON jukebox_track(playlist_id,position,id);
