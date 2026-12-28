package github.partysync.discord;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Store only permitted aggregate data in the same transaction as a recruitment mutation. */
@Repository
public class DiscordOutbox {
    private final JdbcTemplate db;
    public DiscordOutbox(JdbcTemplate db){this.db=db;}
    private static final String SNAPSHOT="""
        SELECT r.group_id,r.id,c.generation,r.recruitment_type,r.title,r.starts_at,r.response_deadline,r.capacity,
            CASE WHEN r.status='OPEN' AND r.response_deadline>now() THEN p.total
                 ELSE coalesce(r.final_participating_count,s.participating_count,p.total) END::int AS participants,
            CASE WHEN r.cancelled THEN 'CANCELLED'
                 WHEN r.manually_confirmed THEN 'CONFIRMED'
                 WHEN s.source_id IS NOT NULL THEN 'SUCCESS'
                 WHEN r.status='CLOSED' AND coalesce(r.final_participating_count,p.total)>=r.capacity THEN 'FULL_CLOSED'
                 WHEN r.status='CLOSED' AND r.updated_at<r.response_deadline THEN 'MANUAL'
                 WHEN r.status='CLOSED' THEN 'DEADLINE'
                 WHEN p.total>=r.capacity THEN 'FULL' ELSE 'OPEN' END AS meeting_status
        FROM recruitment r JOIN discord_connection c ON c.group_id=r.group_id
        LEFT JOIN recruitment_success s ON s.source_id=r.id
        CROSS JOIN LATERAL (SELECT count(*) AS total FROM recruitment_response rr
             JOIN group_member m ON m.id=rr.member_id AND m.group_id=r.group_id AND m.active
             WHERE rr.recruitment_id=r.id AND rr.response='PARTICIPATING') p
        WHERE r.id=? AND ((r.recruitment_type='PLANNED' AND c.planned_enabled)
                       OR (r.recruitment_type='INSTANT' AND c.instant_enabled))
        """;
    @Transactional(propagation=Propagation.MANDATORY)
    public void created(long id){
        db.update("""
            INSERT INTO discord_delivery(group_id,source_id,generation,kind,title,starts_at,deadline,capacity,participants,meeting_status)
            """+SNAPSHOT+" ON CONFLICT(group_id,source_id) DO NOTHING",id);
    }
    @Transactional(propagation=Propagation.MANDATORY)
    public void changed(long id){
        db.update("""
            UPDATE discord_delivery d SET title=s.title,starts_at=s.starts_at,deadline=s.response_deadline,
              capacity=s.capacity,participants=s.participants,meeting_status=s.meeting_status,
              desired_version=d.desired_version+1,updated_at=now(),
              state=CASE WHEN d.state='IDLE' OR d.retryable_failure THEN 'PENDING' ELSE d.state END,
              due_at=CASE WHEN d.state='IDLE' OR d.retryable_failure THEN now() ELSE d.due_at END,
              attempts=CASE WHEN d.retryable_failure THEN 0 ELSE d.attempts END,retryable_failure=false
            FROM (
            """+SNAPSHOT+"""
            ) s WHERE d.group_id=s.group_id AND d.source_id=s.id AND d.generation=s.generation
              AND (d.title,d.starts_at,d.deadline,d.capacity,d.participants,d.meeting_status)
                IS DISTINCT FROM (s.title,s.starts_at,s.response_deadline,s.capacity,s.participants,s.meeting_status)
            """,id);
    }
    @Transactional(propagation=Propagation.MANDATORY)
    public void deleted(long id){
        db.update("""
            UPDATE discord_delivery SET meeting_status='DELETED',desired_version=desired_version+1,updated_at=now(),
              state=CASE WHEN state='IDLE' OR retryable_failure THEN 'PENDING' ELSE state END,
              due_at=CASE WHEN state='IDLE' OR retryable_failure THEN now() ELSE due_at END,
              attempts=CASE WHEN retryable_failure THEN 0 ELSE attempts END,retryable_failure=false
            WHERE source_id=? AND meeting_status<>'DELETED'
            """,id);
    }
    @Transactional(propagation=Propagation.MANDATORY)
    public void memberRemoved(long memberId){
        for(long id:db.queryForList("SELECT recruitment_id FROM recruitment_response WHERE member_id=?",Long.class,memberId))changed(id);
    }
}
