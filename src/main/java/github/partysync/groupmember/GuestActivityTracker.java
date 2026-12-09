package github.partysync.groupmember;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** A successful signed party entry records actual activity without adding HTTP polling. */
@Service
public class GuestActivityTracker {
    private final JdbcTemplate db;
    public GuestActivityTracker(JdbcTemplate db){this.db=db;}
    public void mark(MemberPrincipal member) {
        if(member==null) return;
        // Existing member lookup is made on party entry. Only a guest can update, max once per day.
        db.update("""
           UPDATE group_member SET last_user_activity_at=now()
           WHERE id=? AND group_id=? AND user_id IS NULL AND active
             AND (last_user_activity_at IS NULL OR last_user_activity_at < now()-interval '1 day')
           """,member.groupMemberId(),member.groupId());
    }
}
