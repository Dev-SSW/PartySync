-- Per-event opt-ins do not override device permission or category opt-outs.
CREATE TABLE notification_event_preference (
  member_id BIGINT NOT NULL,
  group_id BIGINT NOT NULL,
  event_key VARCHAR(48) NOT NULL,
  enabled BOOLEAN NOT NULL,
  PRIMARY KEY(member_id,event_key),
  FOREIGN KEY(member_id,group_id) REFERENCES group_member(id,group_id) ON DELETE CASCADE
);
CREATE TABLE notification_quiet_hours (
  member_id BIGINT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  start_time TIME NOT NULL DEFAULT '22:00',
  end_time TIME NOT NULL DEFAULT '08:00',
  FOREIGN KEY(member_id,group_id) REFERENCES group_member(id,group_id) ON DELETE CASCADE,
  CONSTRAINT ck_push_quiet_window CHECK(start_time<>end_time)
);
