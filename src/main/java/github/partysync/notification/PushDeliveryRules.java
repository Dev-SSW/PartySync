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
              WHERE member_id=? AND event_key=?),?::boolean)
            """,Boolean.class,memberId,event,
            true));
    }

    /** Keep push consent intact but suppress activity during an account restriction. */
    public boolean mayDeliver(long memberId) {
        return !Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM group_member m
              JOIN service_account_restriction r ON r.user_id=m.user_id
              WHERE m.id=? AND r.lifted_at IS NULL
                AND (r.ends_at IS NULL OR r.ends_at>now()))
            """,Boolean.class,memberId));
    }
    private static LocalTime toLocalTime(Object value) {
        if(value instanceof LocalTime time) return time;
        if(value instanceof java.sql.Time time) return time.toLocalTime();
        throw new IllegalArgumentException("Invalid configured quiet time");
    }

    /** The returned instant is the end of a member's configured quiet period. */
    public Instant quietUntil(long memberId,Instant now) {
        var rows=db.queryForList("""
            SELECT enabled,start_time,end_time FROM notification_quiet_hours WHERE member_id=?
            """,memberId);
        boolean enabled=!rows.isEmpty() && Boolean.TRUE.equals(rows.getFirst().get("enabled"));
        if(!enabled) return null;
        LocalTime start=rows.isEmpty()?LocalTime.of(22,0):toLocalTime(rows.getFirst().get("start_time"));
        LocalTime end=rows.isEmpty()?LocalTime.of(8,0):toLocalTime(rows.getFirst().get("end_time"));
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
