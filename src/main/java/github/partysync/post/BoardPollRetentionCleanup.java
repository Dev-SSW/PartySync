package github.partysync.post;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Expired board polls are kept for three calendar months after their voting deadline.
 * The parent post, its comments and associated notification links are removed together.
 * Ordinary posts and announcements are never selected by this retention job.
 */
@Service
public class BoardPollRetentionCleanup {
    private final JdbcTemplate db;

    public BoardPollRetentionCleanup(JdbcTemplate db) {
        this.db = db;
    }

    @Scheduled(cron = "0 15 3 * * *", zone = "Asia/Seoul")
    @Transactional
    public void purgeExpiredBoardPolls() {
        List<Long> expired = db.query("""
            SELECT post_id FROM board_poll
            WHERE closes_at < now() - INTERVAL '3 months'
            ORDER BY closes_at, post_id
            LIMIT 200
            """, (rs, row) -> rs.getLong(1));
        for (Long postId : expired) {
            // Notification targets are scalar IDs, not FK relationships.
            db.update("""
                DELETE FROM in_app_notification n
                USING post p
                WHERE n.group_id = p.group_id
                  AND n.target_id = p.id
                  AND n.type IN ('BOARD_POLL', 'COMMENT', 'NOTICE')
                  AND p.id = ?
                """, postId);
            // post_comment and board_poll are cascade children of post.
            // Recheck retention eligibility at deletion to avoid removing another post.
            db.update("""
                DELETE FROM post p
                USING board_poll bp
                WHERE bp.post_id = p.id
                  AND p.id = ?
                  AND bp.closes_at < now() - INTERVAL '3 months'
                """, postId);
        }
    }
}
