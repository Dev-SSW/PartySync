package github.partysync.notification;

import java.time.*;
import java.util.*;
import github.partysync.common.ApiException;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class InAppNotifications {
    private final JdbcTemplate jdbc;
    private final EngagementPushNotifications engagement;

    public InAppNotifications(JdbcTemplate jdbc,EngagementPushNotifications engagement) {
        this.jdbc = jdbc; this.engagement=engagement;
    }

    public record Item(long notificationId, long groupId, String type, String title, String body,
                       Long targetId, Long commentId, LocalDate targetDate,
                       Instant createdAt, Instant readAt, int eventCount, Instant latestEventAt) {}
    public record Page(List<Item> content, int page, int size, long totalElements, boolean hasNext) {}

    /**
     * A stable domain event key prevents duplicate delivery on retries. The caller's
     * transaction owns the business mutation and the notification insert together.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void emit(MemberPrincipal actor, String type, String title, String body,
                     Long target, Long comment, LocalDate date, Long recipient, String event) {
        int inserted=jdbc.update("""
            insert into in_app_notification(recipient_id,group_id,type,title,body,target_id,comment_id,target_date,event_key)
            select m.id,m.group_id,?,?,?,?,?,?,? from group_member m
            join group_member a on a.id=? and a.group_id=m.group_id and a.active
            where m.group_id=? and m.active and m.id<>? and (?::bigint is null or m.id=?)
            on conflict(recipient_id,event_key) do nothing
            """, type, title, body, target, comment, date, event,
            actor.groupMemberId(), actor.groupId(), actor.groupMemberId(), recipient, recipient);
        if(inserted>0 && (type.equals("COMMENT") || type.equals("NOTICE")))
            engagement.enqueueInbox(actor.groupId(),event,type);
    }

    /**
     * Merge all actors' schedule changes per recipient and party into a fixed
     * two-minute window. A changed notification is marked unread again, while
     * existing historical rows remain untouched.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void schedule(MemberPrincipal actor, LocalDate date) {
        jdbc.update("""
            insert into in_app_notification(recipient_id,group_id,type,title,body,target_date,event_key)
            select m.id,m.group_id,'SCHEDULE','일정 변경',
                   '파티원의 가능한 시간이 변경되었어요.',?, 
                   'schedule:2m:' || a.group_id || ':' || floor(extract(epoch from now()) / 120)::bigint
            from group_member m
            join group_member a on a.id=? and a.group_id=m.group_id and a.active
            where m.group_id=? and m.active and m.id<>?
            on conflict (recipient_id,event_key) do update
            set event_count=in_app_notification.event_count+1,
                latest_event_at=now(),
                read_at=null,
                body='최근 2분간 일정이 ' || (in_app_notification.event_count+1) || '회 변경되었어요.',
                target_date=case when in_app_notification.target_date is not distinct from excluded.target_date
                                 then in_app_notification.target_date else null end
            """, date, actor.groupMemberId(), actor.groupId(), actor.groupMemberId());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void removeForPost(long groupId, long postId) {
        jdbc.update("""
            DELETE FROM in_app_notification WHERE group_id=? AND target_id=?
              AND type IN ('COMMENT','NOTICE','BOARD_POLL')
            """, groupId, postId);
    }

    private static final String VISIBLE_TARGET = """
        AND (n.target_id IS NULL OR n.type NOT IN ('COMMENT','NOTICE','BOARD_POLL')
          OR EXISTS(SELECT 1 FROM post p WHERE p.group_id=n.group_id AND p.id=n.target_id))
        AND (n.type <> 'COMMENT' OR n.comment_id IS NULL OR EXISTS (
          SELECT 1 FROM post_comment c WHERE c.id=n.comment_id AND c.post_id=n.target_id
            AND c.group_id=n.group_id AND NOT c.deleted))
        """;

    private void active(MemberPrincipal p) {
        if (p == null || !Boolean.TRUE.equals(jdbc.queryForObject("""
            select exists(select 1 from group_member where id=? and group_id=? and active)
            """, Boolean.class, p.groupMemberId(), p.groupId()))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "접근 권한이 없습니다.");
        }
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(MemberPrincipal p, int page, int size) {
        return list(p,page,size,false);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(MemberPrincipal p, int page, int size, boolean unreadOnly) {
        active(p);
        if (page < 0 || size < 1 || size > 50 || (long) page*size > Integer.MAX_VALUE)
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "조회 범위를 확인하세요.");
        var rows = jdbc.query("""
            select n.* from in_app_notification n where recipient_id=? and group_id=?
              and (? = false or read_at is null)
            """ + VISIBLE_TARGET + """
            order by latest_event_at desc,id desc limit ? offset ?
            """, (r,i) -> new Item(
                r.getLong("id"), r.getLong("group_id"), r.getString("type"),
                r.getString("title"), r.getString("body"),
                r.getObject("target_id", Long.class), r.getObject("comment_id", Long.class),
                r.getObject("target_date", LocalDate.class),
                r.getTimestamp("created_at").toInstant(),
                r.getTimestamp("read_at") == null ? null : r.getTimestamp("read_at").toInstant(),
                r.getInt("event_count"), r.getTimestamp("latest_event_at").toInstant()
            ), p.groupMemberId(), p.groupId(), unreadOnly, size, (long)page*size);
        long total = jdbc.queryForObject("""
            select count(*) from in_app_notification n where recipient_id=? and group_id=?
              and (? = false or read_at is null)
            """ + VISIBLE_TARGET, Long.class, p.groupMemberId(), p.groupId(), unreadOnly);
        return new Page(rows, page, size, total, ((long)page+1)*size < total);
    }

    @Transactional(readOnly = true)
    public long unread(MemberPrincipal p) {
        active(p);
        return jdbc.queryForObject("""
            select count(*) from in_app_notification n
            where recipient_id=? and group_id=? and read_at is null
            """ + VISIBLE_TARGET, Long.class, p.groupMemberId(), p.groupId());
    }

    @Transactional
    public void read(MemberPrincipal p, long id, Integer eventCount) {
        active(p);
        if (jdbc.update("""
            update in_app_notification n set read_at=coalesce(read_at,now())
            where id=? and recipient_id=? and group_id=?
              and (cast(? as integer) is null or n.event_count=?)
            """ + VISIBLE_TARGET, id, p.groupMemberId(), p.groupId(), eventCount, eventCount) == 0) {
            if (eventCount != null && Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from in_app_notification n where id=? and recipient_id=? and group_id=?
                """ + VISIBLE_TARGET + ")", Boolean.class, id, p.groupMemberId(), p.groupId())))
                throw new ApiException(HttpStatus.CONFLICT, "NOTIFICATION_CHANGED", "새 알림이 추가되었습니다.");
            throw new ApiException(HttpStatus.NOT_FOUND, "NOTIFICATION_NOT_FOUND", "알림을 찾을 수 없습니다.");
        }
    }

    @Transactional
    public void readAll(MemberPrincipal p) {
        active(p);
        jdbc.update("""
            update in_app_notification n set read_at=now()
            where recipient_id=? and group_id=? and read_at is null
            """ + VISIBLE_TARGET, p.groupMemberId(), p.groupId());
    }
}
