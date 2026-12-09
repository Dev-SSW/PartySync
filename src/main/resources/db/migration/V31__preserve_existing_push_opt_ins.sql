-- Existing Web Push subscribers previously only received schedule/recruitment pushes.
-- Preserve their earlier effective settings; new subscribers still inherit the
-- newly approved default ON values when they first grant notification access.
INSERT INTO notification_push_preference(member_id,group_id,category,enabled)
SELECT DISTINCT s.group_member_id,m.group_id,cat.category,false
FROM push_subscription s
JOIN group_member m ON m.id=s.group_member_id
CROSS JOIN (VALUES ('BOARD_POLL'),('COMMENT'),('NOTICE')) AS cat(category)
ON CONFLICT(member_id,category) DO NOTHING;
