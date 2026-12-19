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
        db.update("""
            INSERT INTO recruitment_success(source_id,group_id,recruitment_type,capacity,participating_count,closed_at)
            SELECT r.id,r.group_id,r.recruitment_type,r.capacity,count(rr.member_id),r.response_deadline
            FROM recruitment r JOIN recruitment_response rr ON rr.recruitment_id=r.id AND rr.response='PARTICIPATING'
            JOIN group_member m ON m.id=rr.member_id AND m.group_id=rr.group_id AND m.active
            WHERE r.group_id=? AND r.status='OPEN' AND r.response_deadline<=?
                AND r.settlement_eligible AND NOT r.cancelled
            GROUP BY r.id HAVING count(rr.member_id)>=r.capacity
            ON CONFLICT(source_id) DO NOTHING
            """,groupId,boundary);
    }

    public long monthly(long groupId) {
        return db.queryForObject("""
            SELECT count(*) FROM recruitment_success WHERE group_id=?
              AND closed_at>=date_trunc('month',now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'
              AND closed_at<(date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')+interval '1 month') AT TIME ZONE 'Asia/Seoul'
            """,Long.class,groupId);
    }
}
