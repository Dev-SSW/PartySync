package github.partysync.notification;

import java.sql.Timestamp;
import java.time.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Final delivery-time preference check; a queued event is never consent. */
@Service
public class PushDeliveryRules {
    private static final ZoneId SEOUL=ZoneId.of("Asia/Seoul");
    private final JdbcTemplate db;

    public PushDeliveryRules(JdbcTemplate db) { this.db=db; }

    public boolean enabled(long memberId,String event) {
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT COALESCE((SELECT enabled FROM notification_event_preference
              WHERE member_id=? AND event_key=?),true)
            """,Boolean.class,memberId,event));
    }

    /** The returned instant is the end of a member's configured quiet period. */
    public Instant quietUntil(long memberId,Instant now) {
        var rows=db.queryForList("""
            SELECT enabled,start_time,end_time FROM notification_quiet_hours WHERE member_id=?
            """,memberId);
        boolean enabled=rows.isEmpty() || Boolean.TRUE.equals(rows.getFirst().get("enabled"));
        if(!enabled) return null;
        LocalTime start=rows.isEmpty()?LocalTime.of(22,0):((java.sql.Time)rows.getFirst().get("start_time")).toLocalTime();
        LocalTime end=rows.isEmpty()?LocalTime.of(8,0):((java.sql.Time)rows.getFirst().get("end_time")).toLocalTime();
        ZonedDateTime local=now.atZone(SEOUL);
        LocalTime at=local.toLocalTime();
        boolean overnight=start.isAfter(end);
        boolean inside=overnight?(!at.isBefore(start)||at.isBefore(end)):
            (!at.isBefore(start)&&at.isBefore(end));
        if(!inside) return null;
        LocalDate day=local.toLocalDate();
        if(overnight && !at.isBefore(start)) day=day.plusDays(1);
        return ZonedDateTime.of(day,end,SEOUL).toInstant();
    }
}
