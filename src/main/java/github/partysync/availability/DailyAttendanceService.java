package github.partysync.availability;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

/** A day-level signal, never a synthetic availability slot or a recruitment response. */
@Service
public class DailyAttendanceService {
    private final JdbcTemplate db;
    private final GroupService groups;
    private final Clock clock;

    public DailyAttendanceService(JdbcTemplate db, GroupService groups, Clock clock) {
        this.db = db; this.groups = groups; this.clock = clock;
    }
    public enum Response { ATTENDING, DECLINED, UNDECIDED }
    public enum Source { SCHEDULE, MANUAL, NONE }
    public record Person(long memberId, String nickname, Response response, Source source) {}
    public record Today(LocalDate date, List<Person> members) {}
    public record Update(LocalDate date, Response response) {}

    LocalDate today() { return LocalDate.now(clock.withZone(ZoneId.of("Asia/Seoul"))); }

    // An override, including an empty override, takes precedence over a weekly slot.
    private static final String EFFECTIVE = """
        CASE WHEN o.id IS NOT NULL THEN
            CASE WHEN EXISTS (SELECT 1 FROM availability_override_slot s WHERE s.availability_override_id=o.id)
                 THEN 'ATTENDING' ELSE 'DECLINED' END
        WHEN EXISTS (SELECT 1 FROM weekly_availability w WHERE w.group_member_id=m.id AND w.day_of_week=?)
            THEN 'ATTENDING'
        ELSE NULL END
        """;

    private Today snapshot(long groupId, LocalDate date) {
        var rows = db.query("""
            SELECT m.id,m.nickname, a.response AS manual_response,
            """ + EFFECTIVE + """
             AS automatic_response
            FROM group_member m
            LEFT JOIN availability_override o ON o.group_member_id=m.id AND o.target_date=?
            LEFT JOIN daily_attendance a ON a.group_id=m.group_id AND a.member_id=m.id AND a.target_date=?
            WHERE m.group_id=? AND m.active ORDER BY m.id
            """, (rs,i) -> {
                String automatic=rs.getString("automatic_response"), manual=rs.getString("manual_response");
                return new Person(rs.getLong("id"),rs.getString("nickname"),
                    Response.valueOf(automatic!=null?automatic:manual!=null?manual:"UNDECIDED"),
                    automatic!=null?Source.SCHEDULE:manual!=null?Source.MANUAL:Source.NONE);
            }, date.getDayOfWeek().name(),date,date,groupId);
        return new Today(date,rows);
    }

    @Transactional(readOnly=true)
    public Today get(long groupId, MemberPrincipal principal) {
        groups.requireGroupMember(groupId,principal);
        return snapshot(groupId,today());
    }

    @Transactional
    public Today set(long groupId, MemberPrincipal principal, Update request) {
        groups.requireGroupMember(groupId,principal); // serialized with schedule and membership writes
        var date=today();
        if(request==null || request.response()==null || request.date()==null)
            throw new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST","날짜와 참석 여부를 선택해 주세요.");
        if(!date.equals(request.date()))
            throw new ApiException(HttpStatus.CONFLICT,"ATTENDANCE_DATE_CHANGED","날짜가 변경되었습니다. 다시 확인해 주세요.");
        Person me=snapshot(groupId,date).members().stream()
            .filter(p->p.memberId()==principal.groupMemberId()).findFirst().orElseThrow(()->
                new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","접근 권한이 없습니다."));
        if(me.source()==Source.SCHEDULE)
            throw new ApiException(HttpStatus.CONFLICT,"ATTENDANCE_SCHEDULE_EXISTS","등록한 일정이 참석 현황에 우선 적용됩니다.");
        db.update("""
            INSERT INTO daily_attendance(group_id,member_id,target_date,response) VALUES (?,?,?,?)
            ON CONFLICT(group_id,member_id,target_date) DO UPDATE SET response=excluded.response
            """,groupId,principal.groupMemberId(),date,request.response().name());
        return snapshot(groupId,date);
    }

    /** Called after an actual schedule write, inside the existing group/member lock and transaction. */
    void clearIfAutomatic(MemberPrincipal principal) {
        var date=today();
        db.update("""
            DELETE FROM daily_attendance a USING group_member m
            LEFT JOIN availability_override o ON o.group_member_id=m.id AND o.target_date=?
            WHERE a.group_id=m.group_id AND a.member_id=m.id AND a.target_date=?
              AND m.id=? AND (o.id IS NOT NULL OR EXISTS (
                  SELECT 1 FROM weekly_availability w WHERE w.group_member_id=m.id AND w.day_of_week=?))
            """, date,date,principal.groupMemberId(),date.getDayOfWeek().name());
    }

    @Scheduled(cron="0 15 3 * * *",zone="Asia/Seoul")
    public void purge() { db.update("DELETE FROM daily_attendance WHERE target_date<?", today().minusDays(6)); }
}
