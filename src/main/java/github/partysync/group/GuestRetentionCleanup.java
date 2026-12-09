package github.partysync.group;

import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** A bounded daily pass: 180d inactive guests, never historical guest owners. */
@Service
public class GuestRetentionCleanup {
    private final JdbcTemplate db;
    private final GroupService groups;
    private final Clock clock;
    public GuestRetentionCleanup(JdbcTemplate db,GroupService groups,Clock clock){
       this.db=db;this.groups=groups;this.clock=clock;
    }
    @Scheduled(cron="0 45 3 * * *",zone="Asia/Seoul")
    public void purge(){
       Instant cutoff=clock.instant().minus(Duration.ofDays(180));
       List<long[]> candidates=db.query("""
           SELECT group_id,id FROM group_member
           WHERE active AND user_id IS NULL AND role='MEMBER'
             AND last_user_activity_at < ?
           ORDER BY last_user_activity_at,id LIMIT 50
           """,(rs,i)->new long[]{rs.getLong(1),rs.getLong(2)},java.sql.Timestamp.from(cutoff));
       for(long[] row:candidates)groups.purgeInactiveGuest(row[0],row[1],cutoff);
    }
}
