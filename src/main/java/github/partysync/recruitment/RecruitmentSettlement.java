package github.partysync.recruitment;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Immutable successful deadline outcomes; the caller already holds the party lock. */
@Repository
public class RecruitmentSettlement {
    private final JdbcTemplate db;
    public RecruitmentSettlement(JdbcTemplate db){this.db=db;}

    @Transactional(propagation=Propagation.MANDATORY)
    public void captureDue(long groupId) {
        captureDueAt(groupId,db.queryForObject("select clock_timestamp()",java.sql.Timestamp.class));
    }

    @Transactional(propagation=Propagation.MANDATORY)
    public void captureDueAt(long groupId,java.sql.Timestamp boundary) {
        // No retroactive migration of old closed/expired rows. Capture BEFORE removing members or source rows.
        captureCounts(groupId, "r.response_deadline<=? AND r.settlement_eligible", boundary, false);
        db.update("""
            INSERT INTO recruitment_success(source_id,group_id,recruitment_type,capacity,participating_count,closed_at)
            SELECT r.id,r.group_id,r.recruitment_type,r.capacity,r.final_participating_count,r.response_deadline
            FROM recruitment r
            WHERE r.group_id=? AND r.status='OPEN' AND r.response_deadline<=?
                AND r.settlement_eligible AND NOT r.cancelled AND r.final_participating_count>=r.capacity
            ON CONFLICT(source_id) DO NOTHING
            """,groupId,boundary);
    }

    @Transactional(propagation=Propagation.MANDATORY)
    public void captureManualPlanned(long groupId, long recruitmentId) {
        captureCounts(groupId, "r.id=?", recruitmentId, true);
    }

    @Transactional(propagation=Propagation.MANDATORY)
    public void captureConfirmed(long groupId, long id, java.sql.Timestamp boundary) {
        captureCounts(groupId, "r.id=?", id, false);
        db.update("""
            INSERT INTO recruitment_success(source_id,group_id,recruitment_type,capacity,
                participating_count,closed_at,manually_confirmed)
            SELECT id,group_id,recruitment_type,capacity,final_participating_count,?,TRUE
            FROM recruitment WHERE group_id=? AND id=? AND status='OPEN'
            ON CONFLICT(source_id) DO NOTHING
            """,boundary,groupId,id);
    }

    private void captureCounts(long groupId, String condition, Object value, boolean fullOnly) {
        db.update("""
            UPDATE recruitment r SET final_participating_count=s.participating,
                final_declined_count=s.declined,final_undecided_count=s.undecided
            FROM (
                SELECT r.id,
                  count(m.id) FILTER (WHERE rr.response='PARTICIPATING') AS participating,
                  count(m.id) FILTER (WHERE rr.response='DECLINED') AS declined,
                  count(m.id) FILTER (WHERE rr.response='UNDECIDED') AS undecided
                FROM recruitment r LEFT JOIN recruitment_response rr ON rr.recruitment_id=r.id
                LEFT JOIN group_member m ON m.id=rr.member_id AND m.group_id=rr.group_id AND m.active
                WHERE r.group_id=? AND r.status='OPEN' AND %s
                    AND NOT r.cancelled AND r.final_participating_count IS NULL
                GROUP BY r.id
            ) s WHERE r.id=s.id AND r.final_participating_count IS NULL
              AND (NOT ? OR s.participating>=r.capacity)
            """.formatted(condition),groupId,value,fullOnly);
    }

    public long monthly(long groupId) {
        return db.queryForObject("""
            SELECT count(*) FROM recruitment_success WHERE group_id=?
              AND closed_at>=date_trunc('month',now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'
              AND closed_at<(date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')+interval '1 month') AT TIME ZONE 'Asia/Seoul'
            """,Long.class,groupId);
    }
}
