package github.partysync.support;

import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Retention tasks run in small batches to avoid long table locks on OCI E2.1.Micro.
 * They only remove expired content and deliberately preserve ordinary posts/comments.
 */
@Service
public class ServiceDataRetention {
    private final JdbcTemplate db;
    public ServiceDataRetention(JdbcTemplate db) { this.db=db; }

    @Scheduled(cron="0 30 3 * * *",zone="Asia/Seoul")
    @Transactional
    public void purgeExpired() {
        db.update("""
            DELETE FROM in_app_notification WHERE id IN (
              SELECT id FROM in_app_notification
              WHERE created_at < now() - interval '30 days'
              ORDER BY created_at,id LIMIT 200 FOR UPDATE SKIP LOCKED
            )
            """);

        List<Long> overrides=db.query("""
            SELECT o.id FROM availability_override o JOIN group_member m ON m.id=o.group_member_id
            WHERE o.target_date < (now() AT TIME ZONE 'Asia/Seoul')::date - INTERVAL '6 months'
            ORDER BY o.target_date,o.id LIMIT 200 FOR UPDATE OF m SKIP LOCKED
            """,(r,i)->r.getLong(1));
        for(Long id:overrides) {
            db.update("DELETE FROM availability_override_slot WHERE availability_override_id=?",id);
            db.update("""
                WITH expired AS (
                  DELETE FROM availability_override WHERE id=? AND target_date < (now() AT TIME ZONE 'Asia/Seoul')::date - INTERVAL '6 months'
                  RETURNING group_member_id,target_date
                )
                INSERT INTO availability_revision(group_member_id,target_date,revision)
                SELECT group_member_id,target_date,1 FROM expired
                ON CONFLICT (group_member_id,target_date) DO UPDATE SET revision=availability_revision.revision+1
                """,id);
        }

        // Ended recruitment polls only. Active and ordinary board content is unaffected.
        db.update("""
            DELETE FROM recruitment WHERE id IN (
              SELECT id FROM recruitment
              WHERE status='CLOSED' AND response_deadline < now() - CASE WHEN recruitment_type='INSTANT' THEN interval '90 days' ELSE interval '6 months' END
              ORDER BY response_deadline,id LIMIT 200 FOR UPDATE SKIP LOCKED
            )
            """);

        // Keep message mappings for existing recruitments. Delete only orphaned completed
        // mappings after the retention window; test status has no message content.
        db.update("""
            DELETE FROM discord_delivery WHERE (group_id,source_id) IN (
              SELECT d.group_id,d.source_id FROM discord_delivery d
              WHERE d.source_id<>0 AND d.state IN ('IDLE','FAILED','AMBIGUOUS')
                AND NOT EXISTS(SELECT 1 FROM recruitment r WHERE r.id=d.source_id)
                AND d.updated_at < now()-CASE WHEN d.state='IDLE' THEN interval '7 days' ELSE interval '30 days' END
              LIMIT 200 FOR UPDATE SKIP LOCKED
            )
            """);

        // Closed support tickets are kept for 90 days for re-review and then removed.
        db.update("""
            DELETE FROM service_ticket WHERE id IN (
              SELECT id FROM service_ticket
              WHERE resolved_at < now() - interval '90 days'
              ORDER BY resolved_at,id LIMIT 200 FOR UPDATE SKIP LOCKED
            )
            """);
    }
}
