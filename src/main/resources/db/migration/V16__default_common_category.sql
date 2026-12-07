-- Existing parties receive the same built-in category as newly created parties.
-- Do not alter prior Flyway migrations or existing user categories.
INSERT INTO game_category(group_id, name, description, created_at)
SELECT g.id, '공통', '모든 파티원이 이용하는 기본 게시판', LOCALTIMESTAMP
FROM groups g
WHERE NOT EXISTS (
    SELECT 1 FROM game_category c WHERE c.group_id = g.id AND c.name = '공통'
);
