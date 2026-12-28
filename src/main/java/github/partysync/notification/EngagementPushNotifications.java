package github.partysync.notification;

import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** One-hour start reminders, limited unanswered reminders, and weekly digests. */
@Service
public class EngagementPushNotifications {
    private static final Logger log=LoggerFactory.getLogger(EngagementPushNotifications.class);
    private static final ZoneId SEOUL=ZoneId.of("Asia/Seoul");
    private static final String START_ELIGIBLE = """
        r.recruitment_type='PLANNED' AND NOT r.cancelled AND
        (r.manually_confirmed OR EXISTS (
          SELECT 1 FROM recruitment_success s WHERE s.source_id=r.id AND s.group_id=r.group_id
        ))
        """;
    private final JdbcTemplate db;
    private final PushGateway gateway;
    private final PushDeliveryRules rules;
    private final ObjectMapper json;
    private final PushDispatchWakeup wakeup;
    private final PushSubscriptions subscriptions;

    public EngagementPushNotifications(JdbcTemplate db,PushGateway gateway,PushDeliveryRules rules,ObjectMapper json,PushDispatchWakeup wakeup, PushSubscriptions subscriptions) {
        this.db=db;this.gateway=gateway;this.rules=rules;this.json=json;this.wakeup=wakeup;this.subscriptions=subscriptions;
    }

    @Transactional
    public void enqueueDue() {
        enqueueDue(Clock.systemUTC());
    }

    @Transactional
    public void enqueueDue(Clock weeklyClock) {
        // Idempotent inbox rows are independent of Web Push consent.
        db.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            SELECT m.id,r.group_id,'RECRUITMENT','모임 시작 알림',
                   '참여 중인 모임이 1시간 이내에 시작해요: ' || r.title,r.id,'start:' || r.id || ':' || extract(epoch from r.starts_at)::bigint
            FROM recruitment r JOIN recruitment_response rr ON rr.recruitment_id=r.id
            JOIN group_member m ON m.id=rr.member_id AND m.group_id=r.group_id
            WHERE m.active AND rr.response='PARTICIPATING'
              AND r.starts_at>now() AND r.starts_at<=now()+interval '1 hour' AND (""" + START_ELIGIBLE + """
              )
            ON CONFLICT(recipient_id,event_key) DO NOTHING
            """);
        db.update("""
            INSERT INTO suppressed_push_event(user_id,event_key)
            SELECT DISTINCT m.user_id,'start:' || r.id || ':' || extract(epoch from r.starts_at)::bigint
            FROM recruitment r
            JOIN recruitment_response rr ON rr.recruitment_id=r.id
            JOIN group_member m ON m.id=rr.member_id AND m.group_id=r.group_id
            JOIN service_account_restriction restriction ON restriction.user_id=m.user_id
            WHERE m.active AND rr.response='PARTICIPATING'
              AND r.starts_at>now() AND r.starts_at<=now()+interval '1 hour' AND (""" + START_ELIGIBLE + """
              )
              AND restriction.lifted_at IS NULL
              AND (restriction.ends_at IS NULL OR restriction.ends_at>now())
            ON CONFLICT(user_id,event_key) DO NOTHING
            """);
        if(gateway.enabled()) {
            db.update("""
                INSERT INTO engagement_push_delivery(subscription_id,member_id,group_id,kind,target_id,event_key)
                SELECT s.id,m.id,r.group_id,'START',r.id,'start:' || r.id || ':' || extract(epoch from r.starts_at)::bigint
                FROM recruitment r JOIN recruitment_response rr ON rr.recruitment_id=r.id
                JOIN group_member m ON m.id=rr.member_id AND m.group_id=r.group_id
                JOIN push_subscription s ON s.group_member_id=m.id
                LEFT JOIN user_session u ON u.id=s.user_session_id
                LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='RECRUITMENT'
                LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key='RECRUITMENT_START'
                WHERE m.active AND rr.response='PARTICIPATING'
                  AND r.starts_at>now() AND r.starts_at<=now()+interval '1 hour' AND (""" + START_ELIGIBLE + """
                  )
                  AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
                  AND coalesce(p.enabled,true) AND coalesce(ep.enabled,true)
                  AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
                  AND NOT EXISTS(SELECT 1 FROM suppressed_push_event suppressed
                      WHERE suppressed.user_id=m.user_id AND suppressed.event_key=
                        'start:' || r.id || ':' || extract(epoch from r.starts_at)::bigint)
                ON CONFLICT(subscription_id,event_key) DO NOTHING
                """);
        }
        for(int attempt=1;attempt<=2;attempt++) {
            String age=attempt==1?"24":"72",suffix=String.valueOf(attempt);
            // Only unanswered and still-open votes qualify; 'UNDECIDED' is a response.
            db.update("""
                INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
                SELECT m.id,r.group_id,'RECRUITMENT','모임 투표 미응답',
                       '아직 응답하지 않은 모임이 있어요: ' || r.title,r.id,'unanswered:' || r.id || ':'
                    || ?
                FROM recruitment r JOIN group_member m ON m.group_id=r.group_id AND m.active
                WHERE r.recruitment_type='PLANNED' AND r.status='OPEN' AND r.response_deadline>=now()+interval '12 hours'
                  AND r.created_at<=now()-(?::int * interval '1 hour')
                  AND (?::int=1 OR EXISTS (
                    SELECT 1 FROM in_app_notification prior
                    WHERE prior.recipient_id=m.id
                      AND prior.event_key='unanswered:' || r.id || ':1'
                      AND prior.created_at<=now()-interval '48 hours'
                  ))
                  AND NOT EXISTS(SELECT 1 FROM recruitment_response rr
                      WHERE rr.recruitment_id=r.id AND rr.member_id=m.id)
                ON CONFLICT(recipient_id,event_key) DO NOTHING
                """,suffix,Integer.valueOf(age),attempt);
        }
        enqueueUnansweredPush();
        enqueueWeekly(weeklyClock);
        wakeup.afterCommit(java.time.Duration.ZERO);
    }

    private static final String UNANSWERED_WINDOW = """
        r.recruitment_type='PLANNED' AND r.status='OPEN'
          AND r.response_deadline<=now()+interval '24 hours'
          AND r.response_deadline>now()+interval '23 hours'
          AND r.created_at<=r.response_deadline-interval '24 hours'
          AND NOT EXISTS(SELECT 1 FROM recruitment_response rr
              WHERE rr.recruitment_id=r.id AND rr.member_id=m.id)
        """;

    private void enqueueUnansweredPush() {
        db.update("""
            INSERT INTO suppressed_push_event(user_id,event_key)
            SELECT DISTINCT m.user_id,'unanswered:' || r.id || ':24h'
            FROM recruitment r JOIN group_member m ON m.group_id=r.group_id AND m.active
            JOIN service_account_restriction restriction ON restriction.user_id=m.user_id
            WHERE restriction.lifted_at IS NULL
              AND (restriction.ends_at IS NULL OR restriction.ends_at>now())
              AND (
            """+UNANSWERED_WINDOW+"""
            ) ON CONFLICT(user_id,event_key) DO NOTHING
            """);
        if(!gateway.enabled()) return;
        db.update("""
            INSERT INTO engagement_push_delivery(subscription_id,member_id,group_id,kind,target_id,event_key)
            SELECT s.id,m.id,r.group_id,'UNANSWERED_1',r.id,'unanswered:' || r.id || ':24h'
            FROM recruitment r JOIN group_member m ON m.group_id=r.group_id AND m.active
            JOIN push_subscription s ON s.group_member_id=m.id
            LEFT JOIN user_session u ON u.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='RECRUITMENT'
            LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key='RECRUITMENT_UNANSWERED'
            WHERE (s.user_session_id IS NULL OR u.revoked_at IS NULL)
              AND coalesce(p.enabled,true) AND coalesce(ep.enabled,true)
              AND NOT EXISTS(SELECT 1 FROM suppressed_push_event suppressed
                  WHERE suppressed.user_id=m.user_id AND suppressed.event_key='unanswered:' || r.id || ':24h')
              AND NOT EXISTS(SELECT 1 FROM engagement_push_delivery prior
                  WHERE prior.member_id=m.id AND prior.target_id=r.id
                    AND prior.kind IN ('UNANSWERED_1','UNANSWERED_2') AND prior.delivered_at IS NOT NULL)
              AND (
            """+UNANSWERED_WINDOW+"""
            ) ON CONFLICT(subscription_id,event_key) DO NOTHING
            """);
    }

    /** One prompt notification per created board poll and subscribed device (not a digest).
     * It is enqueued atomically with the post, poll and chat system announcement. */
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void enqueueBoardPollCreated(long groupId,long postId,
            github.partysync.groupmember.auth.MemberPrincipal actor) {
        if(!gateway.enabled()) return;
        db.update("""
            INSERT INTO engagement_push_delivery(
                subscription_id,member_id,group_id,kind,target_id,event_key,due_at)
            SELECT s.id,m.id,?,'POLL_CREATED',?,'board-poll-created:' || ?,now()
            FROM push_subscription s
            JOIN group_member m ON m.id=s.group_member_id
            LEFT JOIN user_session u ON u.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='BOARD_POLL'
            LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key='BOARD_POLL_CREATED'
            WHERE m.group_id=? AND m.active AND m.id<>?
              AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
              AND coalesce(p.enabled,true) AND coalesce(ep.enabled,true)
                  AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
            ON CONFLICT(subscription_id,event_key) DO NOTHING
            """,groupId,postId,postId,groupId,actor.groupMemberId());
        wakeup.afterCommit(java.time.Duration.ZERO);
    }

    /** Batch comments in 30-second windows; send all other event types promptly. */
    @Transactional
    public void enqueueInbox(long groupId,String key,String kind) {
        if(!gateway.enabled()) return;
        if(!List.of("COMMENT","NOTICE","POLL_CLOSED","RECRUITMENT_CLOSED","INSTANT_CLOSED").contains(kind)) return;
        String category=switch(kind) {
            case "COMMENT" -> "COMMENT";
            case "NOTICE" -> "NOTICE";
            case "RECRUITMENT_CLOSED","INSTANT_CLOSED" -> "RECRUITMENT";
            default -> "BOARD_POLL";
        };
        String preference=switch(kind) {
            case "COMMENT" -> "COMMENT_NEW";
            case "NOTICE" -> "NOTICE_NEW";
            case "RECRUITMENT_CLOSED" -> "RECRUITMENT_CLOSED";
            case "INSTANT_CLOSED" -> "INSTANT_RECRUITMENT";
            default -> "BOARD_POLL_CLOSED";
        };
        String deliveryKey=kind.equals("COMMENT")
            ? "digest:COMMENT:"+(Instant.now().getEpochSecond()/30)
            : "inbox:"+key;
        db.update("""
            WITH recipients AS (
                SELECT s.id AS subscription_id,n.id AS notification_id,
                       n.recipient_id,n.group_id,n.target_id
                FROM in_app_notification n
                JOIN push_subscription s ON s.group_member_id=n.recipient_id
                JOIN group_member m ON m.id=n.recipient_id AND m.active
                LEFT JOIN user_session u ON u.id=s.user_session_id
                LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category=?
                LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key=?
                WHERE n.group_id=? AND n.event_key=?
                  AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
                  AND coalesce(p.enabled,true) AND coalesce(ep.enabled,?::boolean)
                  AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
            ), queued AS (
                INSERT INTO engagement_push_delivery(
                  subscription_id,member_id,group_id,kind,target_id,event_key,due_at)
                SELECT subscription_id,recipient_id,group_id,?,target_id,?,
                  CASE WHEN ?::text='COMMENT'
                    THEN to_timestamp((floor(extract(epoch from now())/30)+1)*30+1)
                    ELSE now() END
                FROM recipients
                WHERE true
                ON CONFLICT(subscription_id,event_key) DO UPDATE
                  SET event_count=engagement_push_delivery.event_count+1,
                      target_id=excluded.target_id
                  WHERE engagement_push_delivery.sent_at IS NULL
                RETURNING id,subscription_id
            )
            INSERT INTO engagement_push_inbox_item(delivery_id,notification_id)
            SELECT queued.id,recipients.notification_id
            FROM queued JOIN recipients ON recipients.subscription_id=queued.subscription_id
            ON CONFLICT DO NOTHING
            """,category,preference,groupId,key,
            true,
            kind,deliveryKey,kind);
        // Comments are due at the next 30-second wall-clock boundary (+1s).
        long delay = kind.equals("COMMENT")
            ? 30 - Math.floorMod(Instant.now().getEpochSecond(), 30) + 2 : 0;
        wakeup.afterCommit(java.time.Duration.ofSeconds(delay));
    }

    static String weeklyWhere() {
        return """
              NOT EXISTS (
                SELECT 1 FROM generate_series(?::date, (?::date+interval '6 days')::date,
                                               interval '1 day') AS wd(day)
                LEFT JOIN availability_override o ON o.group_member_id=m.id AND o.target_date=wd.day::date
                WHERE (o.id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM availability_override_slot os
                    WHERE os.availability_override_id=o.id))
                   OR (o.id IS NULL AND EXISTS (
                    SELECT 1 FROM weekly_availability w
                    WHERE w.group_member_id=m.id AND w.day_of_week=upper(trim(to_char(wd.day,'FMDay')))))
              )
            """;
    }

    private record WeeklyCandidate(long memberId,long groupId,Long userId,String endpointHash,long subscriptionId) { }

    private void enqueueWeekly(Clock clock) {
        ZonedDateTime now=clock.instant().atZone(SEOUL);
        // Catch a short scheduler restart after 09:00, without sending all day.
        if(now.getDayOfWeek()!=DayOfWeek.MONDAY || now.getHour()!=9) return;
        enqueueWeeklyForWeek(now.toLocalDate());
    }

    // Package-visible so PostgreSQL integration tests can scan the same week
    // repeatedly and verify the stable identity when its representative changes.
    void enqueueWeeklyForWeek(LocalDate week) {
        String missing=weeklyWhere();
        // The in-app reminder is independent of browser Web Push subscriptions.
        db.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_date,event_key)
            SELECT m.id,m.group_id,'SCHEDULE','이번 주 일정 확인',
              '이번 주 가능한 시간을 확인해 주세요.',?::date,
              'weekly:' || ?::text || ':' || m.group_id
            FROM group_member m
            WHERE m.active AND """+missing+"""
            ON CONFLICT(recipient_id,event_key) DO NOTHING
            """,week,week.toString(),week,week);
        // Durable account/week suppression survives device or representative changes.
        db.update("""
            INSERT INTO suppressed_push_event(user_id,event_key)
            SELECT DISTINCT m.user_id,'weekly:' || ?::text
            FROM group_member m
            JOIN service_account_restriction restriction ON restriction.user_id=m.user_id
            WHERE m.active AND restriction.lifted_at IS NULL
              AND (restriction.ends_at IS NULL OR restriction.ends_at>now())
              AND """+missing+"""
            ON CONFLICT(user_id,event_key) DO NOTHING
            """,week.toString(),week,week);
        if(!gateway.enabled()) return;
        var raw=db.query("""
            SELECT m.id,m.group_id,m.user_id,s.endpoint_hash,s.id
            FROM group_member m JOIN push_subscription s ON s.group_member_id=m.id
            LEFT JOIN user_session u ON u.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='SCHEDULE'
            LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key='WEEKLY_CHECK'
            WHERE m.active AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
              AND coalesce(p.enabled,true) AND coalesce(ep.enabled,true)
                  AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
              AND NOT EXISTS(SELECT 1 FROM suppressed_push_event suppressed
                  WHERE suppressed.user_id=m.user_id
                    AND suppressed.event_key='weekly:' || ?::text)
              AND """+missing+"""
            ORDER BY m.id,s.id
            """,(rs,i)->new WeeklyCandidate(rs.getLong(1),rs.getLong(2),
                (Long)rs.getObject(3),rs.getString(4),rs.getLong(5)),
            week.toString(),week,week);
        // One notification per account and device. Guest memberships remain independent.
        var grouped=new LinkedHashMap<String,List<WeeklyCandidate>>();
        for(var row:raw) {
            String account=row.userId()!=null?"account:"+row.userId():"guest:"+row.memberId();
            grouped.computeIfAbsent(account+":"+row.endpointHash(),unused->new ArrayList<>()).add(row);
        }
        // Only external pushes are aggregated across a user's account parties.
        for(var rows:grouped.values()) {
            var first=rows.getFirst();
            String receiptKey="weekly:"+week+":"+
                (first.userId()!=null?"account:"+first.userId():"guest:"+first.memberId())+
                ":endpoint:"+first.endpointHash();
            // Queue only if no successful push was previously accepted for this
            // account/device/week. This receipt survives subscription deletion.
            db.update("""
                INSERT INTO engagement_push_delivery(subscription_id,member_id,group_id,kind,event_key,dedup_key)
                SELECT ?,?,?,'WEEKLY',?,?
                WHERE NOT EXISTS(SELECT 1 FROM weekly_push_receipt WHERE receipt_key=?)
                ON CONFLICT DO NOTHING
                """,first.subscriptionId(),first.memberId(),first.groupId(),
                "weekly:"+week,receiptKey,receiptKey);
        }
    }

    private record Delivery(long id,long subscriptionId,long memberId,long groupId,
                            String kind,Long targetId,String key,int attempts,int count,
                            String dedupKey,Timestamp lease) {}

    public boolean dispatch() {
        if(!gateway.enabled()) return false;
        for(int i=0;i<20;i++) {
            List<Delivery> claims=db.query("""
                WITH next AS (SELECT id FROM engagement_push_delivery WHERE due_at<=now() AND sent_at IS NULL
                  ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
                UPDATE engagement_push_delivery d SET due_at=now()+interval '60 seconds'
                FROM next WHERE d.id=next.id
                RETURNING d.id,d.subscription_id,d.member_id,d.group_id,d.kind,d.target_id,
                          d.event_key,d.attempts,d.event_count,d.dedup_key,d.due_at
                """,(rs,n)->new Delivery(rs.getLong(1),rs.getLong(2),rs.getLong(3),
                    rs.getLong(4),rs.getString(5),(Long)rs.getObject(6),rs.getString(7),
                    rs.getInt(8),rs.getInt(9),rs.getString(10),rs.getTimestamp(11)));
            if(claims.isEmpty())return false;
            deliver(claims.getFirst());
        }
        return true; // Batch limit reached; more due rows may remain.
    }

    private void deliver(Delivery job) {
        if (job.kind().equals("WEEKLY")) { deliverWeekly(job); return; }
        var rows=db.queryForList("""
            SELECT s.endpoint,s.p256dh,s.auth,s.revision,m.id AS member_id,m.user_id,s.endpoint_hash,g.name
            FROM engagement_push_delivery d JOIN push_subscription s ON s.id=d.subscription_id
            JOIN group_member m ON m.id=s.group_member_id AND m.id=d.member_id AND m.active
            JOIN groups g ON g.id=m.group_id
            LEFT JOIN user_session u ON u.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category=
              CASE d.kind
                WHEN 'COMMENT' THEN 'COMMENT'
                WHEN 'NOTICE' THEN 'NOTICE'
                WHEN 'POLL_CLOSED' THEN 'BOARD_POLL'
                WHEN 'POLL_CREATED' THEN 'BOARD_POLL'
                ELSE 'RECRUITMENT' END
            WHERE d.id=? AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
              AND coalesce(p.enabled,true)
            """,job.id());
        if(rows.isEmpty()) { complete(job); return; }
        var member=rows.getFirst();
        String event=switch(job.kind()) {
            case "START" -> "RECRUITMENT_START";
            case "UNANSWERED_1","UNANSWERED_2" -> "RECRUITMENT_UNANSWERED";
            case "COMMENT" -> "COMMENT_NEW";
            case "NOTICE" -> "NOTICE_NEW";
            case "POLL_CLOSED" -> "BOARD_POLL_CLOSED";
            case "POLL_CREATED" -> "BOARD_POLL_CREATED";
            case "RECRUITMENT_CLOSED" -> "RECRUITMENT_CLOSED";
            case "INSTANT_CLOSED" -> "INSTANT_RECRUITMENT";
            default -> throw new IllegalStateException("Unexpected push kind");
        };
        if(job.kind().equals("INSTANT_CLOSED")&&!Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM recruitment r WHERE r.id=? AND r.group_id=? AND r.recruitment_type='INSTANT'
                AND r.status='CLOSED' AND (CASE WHEN r.cancelled OR r.manually_confirmed THEN r.updated_at ELSE r.response_deadline END)>now()-interval '15 minutes')
            """,Boolean.class,job.targetId(),job.groupId()))) {complete(job);return;}
        if(!rules.mayDeliver(job.memberId()) || !rules.enabled(job.memberId(),event)) {complete(job);return;}
        if(job.kind().startsWith("UNANSWERED_") && !job.key().equals("unanswered:"+job.targetId()+":24h")) {
            complete(job);return;
        }
        String title,body,url;
        Instant validUntil=null;
        Object displayGroup=job.groupId(), displayParty=member.get("name");
        if(job.kind().equals("POLL_CREATED")) {
            // A deleted poll must not trigger a stale notification; never reveal
            // another party's post or send the author's own creation to themselves.
            var boardPoll=db.queryForList("""
                SELECT p.title FROM post p
                JOIN board_poll bp ON bp.post_id=p.id AND bp.group_id=p.group_id
                WHERE p.id=? AND p.group_id=? AND p.author_id<>?
                """,job.targetId(),job.groupId(),job.memberId());
            if(boardPoll.isEmpty()) { complete(job); return; }
            title=PushTitles.party(member.get("name"),"새 게시판 투표");
            body="새 게시판 투표가 등록됐어요: "+boardPoll.getFirst().get("title");
            url="/groups/"+job.groupId()+"/posts/"+job.targetId();
        } else if(List.of("COMMENT","NOTICE","POLL_CLOSED","RECRUITMENT_CLOSED","INSTANT_CLOSED").contains(job.kind())) {
            boolean digest=job.kind().equals("COMMENT");
            // Immediate pushes use the exact originating inbox event. A second
            // notice must never reuse the latest unread notice's payload.
            String notificationKey=digest?null:job.key().substring("inbox:".length());
            // Each 30-second comment window has its own durable delivery ID.
            // Never include the following window, even if its due_at is within
            // 60 seconds: doing so merges messages and can suppress the next push.
            var inbox=digest ? db.queryForList("""
                SELECT DISTINCT n.id,n.body,n.target_id FROM engagement_push_inbox_item link
                JOIN engagement_push_delivery d ON d.id=link.delivery_id
                JOIN in_app_notification n ON n.id=link.notification_id
                JOIN post item ON item.id=n.target_id AND item.group_id=n.group_id
                LEFT JOIN post_comment c ON c.id=n.comment_id AND c.post_id=item.id
                  AND c.group_id=n.group_id
                WHERE d.id=? AND d.kind='COMMENT' AND d.sent_at IS NULL
                  AND n.recipient_id=? AND n.group_id=? AND n.type='COMMENT' AND n.read_at IS NULL
                  AND n.comment_id IS NOT NULL AND c.id IS NOT NULL AND NOT c.deleted
                ORDER BY n.id DESC
                """,job.id(),job.memberId(),job.groupId()) : db.queryForList("""
                SELECT n.title,n.body,n.target_id FROM in_app_notification n
                LEFT JOIN post item ON item.id=n.target_id AND item.group_id=n.group_id
                WHERE n.recipient_id=? AND n.group_id=?
                  AND n.type=? AND (?::text IS NULL OR n.event_key=?)
                  AND n.read_at IS NULL
                  AND (?::text IN ('RECRUITMENT_CLOSED','INSTANT_CLOSED') OR item.id IS NOT NULL)
                  AND (?::text<>'NOTICE' OR item.pinned)
                ORDER BY n.id DESC LIMIT 1
                """,job.memberId(),job.groupId(),
                job.kind().equals("POLL_CLOSED")?"BOARD_POLL":
                    (job.kind().equals("RECRUITMENT_CLOSED")||job.kind().equals("INSTANT_CLOSED"))?"RECRUITMENT":job.kind(),
                notificationKey,notificationKey,job.kind(),job.kind());
            if(inbox.isEmpty()) {complete(job);return;}
            title=PushTitles.party(member.get("name"),switch(job.kind()) {
                case "NOTICE" -> "고정 공지";
                case "COMMENT" -> "새 댓글";
                case "RECRUITMENT_CLOSED" -> "모임 확정".equals(inbox.getFirst().get("title")) ? "모임 확정" : "모임 투표 마감";
                case "INSTANT_CLOSED" -> (String)inbox.getFirst().get("title");
                default -> "게시판 투표 마감";
            });
            int currentCount=digest?inbox.size():job.count();
            body=digest&&currentCount>1
                ? (job.kind().equals("COMMENT")?"새 댓글":"새 공지")+" "+currentCount+"건이 등록되었어요."
                : (String)inbox.getFirst().get("body");
            url=(job.kind().equals("RECRUITMENT_CLOSED")||job.kind().equals("INSTANT_CLOSED"))
                ? "/groups/"+job.groupId()+"/recruitments/"+inbox.getFirst().get("target_id")
                : currentCount>1?"/groups/"+job.groupId()+"/posts"
                : "/groups/"+job.groupId()+"/posts/"+inbox.getFirst().get("target_id");
        } else {
            var recruit=db.queryForList("""
                SELECT r.title,r.starts_at,r.response_deadline,r.status, (""" + START_ELIGIBLE + """
                  ) AS start_eligible,
                  extract(epoch from r.starts_at)::bigint AS starts_epoch
                FROM recruitment r WHERE r.id=? AND r.group_id=?
                """,job.targetId(),job.groupId());
            if(recruit.isEmpty()) {complete(job);return;}
            var r=recruit.getFirst();
            boolean starting=job.kind().equals("START");
            boolean qualifies=Boolean.TRUE.equals(db.queryForObject(starting?"""
                SELECT EXISTS(SELECT 1 FROM recruitment_response
                    WHERE recruitment_id=? AND member_id=? AND response='PARTICIPATING')
                """:"""
                SELECT NOT EXISTS(SELECT 1 FROM recruitment_response
                    WHERE recruitment_id=? AND member_id=?)
                """,Boolean.class,job.targetId(),job.memberId()));
            Instant start=((Timestamp)r.get("starts_at")).toInstant();
            Instant deadline=((Timestamp)r.get("response_deadline")).toInstant();
            validUntil=starting?start:deadline.minus(Duration.ofHours(23));
            Instant now=Instant.now();
            boolean validStart= start.isAfter(now)
                && !start.isAfter(now.plus(Duration.ofHours(1)))
                && Boolean.TRUE.equals(r.get("start_eligible"))
                && job.key().equals("start:"+job.targetId()+":"+r.get("starts_epoch"));
            if(!qualifies || (starting ? !validStart
                : !"OPEN".equals(r.get("status")) || deadline.isAfter(now.plus(Duration.ofHours(24)))
                    || !deadline.isAfter(now.plus(Duration.ofHours(23))))) {
                complete(job);return;
            }
            title=PushTitles.party(member.get("name"),starting?"모임 시작 알림":"모임 투표 미응답");
            body=starting?"참여 중인 모임이 곧 시작해요: "+r.get("title"):
                "아직 응답하지 않은 모임이 있어요: "+r.get("title");
            url="/groups/"+job.groupId()+"/recruitments/"+job.targetId();
        }
        var quiet=rules.quietUntil(job.memberId(),Instant.now());
        if(quiet!=null) {
            if(validUntil!=null && !quiet.isBefore(validUntil)) {complete(job);return;}
            db.update("UPDATE engagement_push_delivery SET due_at=? WHERE id=? AND due_at=?",
                Timestamp.from(quiet),job.id(),job.lease());
            return;
        }
        try {
            String displayEvent=event;
            if(job.kind().equals("RECRUITMENT_CLOSED")||job.kind().equals("INSTANT_CLOSED")) {
                var outcomes=db.queryForList("""
                    SELECT r.title,r.cancelled,r.manually_confirmed,
                        r.updated_at<r.response_deadline AND COALESCE(r.final_participating_count,0)<r.capacity AS underfilled_manual,
                        EXISTS(SELECT 1 FROM recruitment_success s WHERE s.source_id=r.id) AS success
                    FROM recruitment r WHERE r.id=? AND r.group_id=?
                    """,job.targetId(),job.groupId());
                if(outcomes.isEmpty()) {complete(job);return;}
                displayEvent="RECRUITMENT_CLOSED";
                {
                    var outcome=outcomes.getFirst();
                    if(Boolean.TRUE.equals(outcome.get("underfilled_manual")) &&
                        !Boolean.TRUE.equals(outcome.get("manually_confirmed")) && !Boolean.TRUE.equals(outcome.get("success"))) {
                        complete(job);return;
                    }
                    if(Boolean.TRUE.equals(outcome.get("cancelled"))) displayEvent="RECRUITMENT_CANCELLED";
                    else if(Boolean.TRUE.equals(outcome.get("manually_confirmed"))||Boolean.TRUE.equals(outcome.get("success"))) {
                        displayEvent="RECRUITMENT_CONFIRMED";
                        title=PushTitles.party(member.get("name"),"모임 확정");
                        body="모임이 확정되었어요: "+outcome.get("title");
                    }
                }
            }
            String payload=json.writeValueAsString(PushPayload.of(title,body,url,
                "engagement:"+job.groupId()+":"+job.kind()+":"+job.id(),displayEvent,
                displayGroup,displayParty,member.get("user_id"),job.memberId()));
            int status=gateway.send((String)member.get("endpoint"),(String)member.get("p256dh"),
                (String)member.get("auth"),payload);
            if(status==404||status==410) {
                if (!subscriptions.removeIfCurrent(job.subscriptionId(), ((Number)member.get("revision")).longValue())) retry(job);
            } else if(status>=200&&status<300) {
                // Completion is scoped to the claimed delivery and lease.
                // Adjacent comment windows remain pending until their own due time.
                delivered(job);
            }
            else if(status==429||status>=500) retry(job);
            else complete(job);
        }catch(InterruptedException e) {
            Thread.currentThread().interrupt();retry(job);
        }catch(Exception e) {
            log.warn("Engagement Web Push failed for delivery {}",job.id());retry(job);
        }
    }

    private void deliverWeekly(Delivery job) {
        if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM weekly_push_receipt WHERE receipt_key=?)",Boolean.class,job.dedupKey()))) {
            complete(job); return;
        }
        var candidates = weeklyRecipients(job);
        if (candidates.isEmpty()) { complete(job); return; }
        var representative = candidates.getFirst();
        var quiet = rules.quietUntil(((Number)representative.get("member_id")).longValue(), Instant.now());
        if (quiet != null) {
            db.update("UPDATE engagement_push_delivery SET due_at=? WHERE id=? AND due_at=?", Timestamp.from(quiet), job.id(), job.lease());
            return;
        }
        long parties = candidates.stream().map(row -> row.get("group_id")).distinct().count();
        String name = (String)representative.get("name");
        var group = representative.get("group_id");
        String title = parties == 1 ? PushTitles.party(name,"이번 주 일정 확인") : "PartySync · 이번 주 일정 확인";
        String body = parties == 1 ? name + "의 이번 주 가능한 시간을 확인해 주세요." : parties + "개 파티의 이번 주 가능한 시간을 확인해 주세요.";
        String url = parties == 1 ? "/groups/" + group : "/";
        try {
            String payload = json.writeValueAsString(PushPayload.of(title,body,url,
                "engagement:weekly:" + job.id(), "WEEKLY_CHECK",
                parties == 1 ? group : null, parties == 1 ? name : null,
                representative.get("user_id"), ((Number)representative.get("member_id")).longValue()));
            int status = gateway.send((String)representative.get("endpoint"), (String)representative.get("p256dh"),
                (String)representative.get("auth"), payload);
            if (status >= 200 && status < 300) delivered(job);
            else if (status == 404 || status == 410) {
                subscriptions.removeIfCurrent(((Number)representative.get("subscription_id")).longValue(),
                    ((Number)representative.get("revision")).longValue());
                retry(job);
            } else if (status == 429 || status >= 500) retry(job);
            else complete(job);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt(); retry(job);
        } catch (Exception error) {
            log.warn("Weekly Web Push failed for delivery {}", job.id()); retry(job);
        }
    }

    private List<Map<String,Object>> weeklyRecipients(Delivery job) {
        if (job.dedupKey()==null || !job.key().startsWith("weekly:")) return List.of();
        String week=job.key().substring("weekly:".length());
        return db.queryForList("""
            SELECT m.id AS member_id,m.group_id,m.user_id,g.name,s.id AS subscription_id,s.endpoint,s.p256dh,s.auth,s.revision
            FROM push_subscription s JOIN group_member m ON m.id=s.group_member_id AND m.active
            JOIN groups g ON g.id=m.group_id
            LEFT JOIN user_session u ON u.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='SCHEDULE'
            LEFT JOIN notification_event_preference ep ON ep.member_id=m.id AND ep.event_key='WEEKLY_CHECK'
            WHERE s.endpoint_hash=split_part(?,':',6)
              AND (? || ':' || CASE WHEN m.user_id IS NOT NULL THEN 'account:' || m.user_id ELSE 'guest:' || m.id END
                || ':endpoint:' || s.endpoint_hash)=?
              AND (s.user_session_id IS NULL OR u.revoked_at IS NULL)
              AND coalesce(p.enabled,true) AND coalesce(ep.enabled,true)
                  AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
              AND """+weeklyWhere()+"""
            ORDER BY m.id,s.id
            """,job.dedupKey(),job.key(),job.dedupKey(),LocalDate.parse(week),LocalDate.parse(week));
    }

    public void cleanupSent() {
        db.update("""
            DELETE FROM engagement_push_delivery WHERE id IN (
              SELECT id FROM engagement_push_delivery
              WHERE sent_at<now()-interval '400 days'
              ORDER BY sent_at,id LIMIT 500 FOR UPDATE SKIP LOCKED)
            """);
        // Keep weekly receipts over a full year so the week-specific key is
        // durable without creating an unbounded table.
        db.update("""
            DELETE FROM weekly_push_receipt WHERE receipt_key IN (
              SELECT receipt_key FROM weekly_push_receipt
              WHERE delivered_at<now()-interval '400 days'
              ORDER BY delivered_at,receipt_key LIMIT 500 FOR UPDATE SKIP LOCKED)
            """);
        db.update("""
            DELETE FROM suppressed_push_event WHERE (user_id,event_key) IN (
              SELECT user_id,event_key FROM suppressed_push_event
              WHERE suppressed_at<now()-interval '400 days'
              ORDER BY suppressed_at,user_id,event_key LIMIT 500 FOR UPDATE SKIP LOCKED)
            """);
    }

    private void delivered(Delivery job) {
        if(job.kind().equals("WEEKLY")) {
            // The receipt has no foreign key to push_subscription or group_member.
            // An unsubscribe may cascade-delete the delivery, never this receipt.
            db.update("""
                INSERT INTO weekly_push_receipt(receipt_key,delivered_at)
                VALUES(?,now()) ON CONFLICT(receipt_key) DO NOTHING
                """,job.dedupKey());
        }
        db.update("UPDATE engagement_push_delivery SET sent_at=now(),delivered_at=now() WHERE id=? AND due_at=?",
            job.id(),job.lease());
    }
    private void complete(Delivery job) {
        // Preserve the event key after successful/skipped dispatch: the scheduler
        // must not create another push for the same reminder on its next scan.
        db.update("UPDATE engagement_push_delivery SET sent_at=now() WHERE id=? AND due_at=?",
            job.id(),job.lease());
    }
    private void retry(Delivery job) {
        if(job.attempts()>=2) {complete(job);return;}
        db.update("UPDATE engagement_push_delivery SET attempts=attempts+1,due_at=now()+interval '1 minute' WHERE id=? AND due_at=?",
            job.id(),job.lease());
    }
}
