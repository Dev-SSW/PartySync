package github.partysync.recruitment;

import github.partysync.notification.PushGateway;
import github.partysync.notification.PushDeliveryRules;
import github.partysync.notification.PushTitles;
import github.partysync.notification.PushPayload;
import github.partysync.notification.PushDispatchWakeup;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/** A durable Web Push queue; provider I/O is outside business transactions. */
@Service
public class RecruitmentPushNotifications {
    private static final Logger log=LoggerFactory.getLogger(RecruitmentPushNotifications.class);
    private final JdbcTemplate db;
    private final PushGateway gateway;
    private final ObjectMapper json;
    private final PushDeliveryRules rules;
    private final PushDispatchWakeup wakeup;

    private final github.partysync.notification.PushSubscriptions subscriptions;

    public RecruitmentPushNotifications(JdbcTemplate db,PushGateway gateway,ObjectMapper json,PushDeliveryRules rules,PushDispatchWakeup wakeup, github.partysync.notification.PushSubscriptions subscriptions) {
        this.subscriptions=subscriptions;
        this.db=db; this.gateway=gateway; this.json=json; this.rules=rules; this.wakeup=wakeup;
    }

    @Transactional(propagation=Propagation.MANDATORY)
    public void enqueue(long groupId,long recruitmentId,MemberPrincipal actor,String eventKey,
                        String kind,Long onlyRecipient) {
        if(!gateway.enabled()) return;
        db.update("""
            INSERT INTO recruitment_push_delivery(recruitment_id,group_id,subscription_id,event_key,kind,due_at)
            SELECT ?,?,s.id,?,?,now()
            FROM push_subscription s
            JOIN group_member m ON m.id=s.group_member_id
            LEFT JOIN user_session us ON us.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='RECRUITMENT'
            WHERE m.group_id=? AND m.active AND m.id<>?
              AND (?::bigint IS NULL OR m.id=?)
              AND (s.user_session_id IS NULL OR us.revoked_at IS NULL)
              AND coalesce(p.enabled,true)
              AND NOT EXISTS(SELECT 1 FROM service_account_restriction restriction
                      WHERE restriction.user_id=m.user_id AND restriction.lifted_at IS NULL
                        AND (restriction.ends_at IS NULL OR restriction.ends_at>now()))
            ON CONFLICT(subscription_id,event_key) DO NOTHING
            """,recruitmentId,groupId,eventKey,kind,groupId,actor.groupMemberId(),onlyRecipient,onlyRecipient);
        wakeup.afterCommit(Duration.ZERO);
    }

    private record Delivery(long id,long subscriptionId,long recruitmentId,String kind,int attempts,Timestamp lease) {}

    public boolean dispatch() {
        if(!gateway.enabled()) return false;
        for(int i=0;i<20;i++) {
            List<Delivery> claimed=db.query("""
                WITH next AS (
                  SELECT id FROM recruitment_push_delivery
                  WHERE due_at<=now() ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 1
                )
                UPDATE recruitment_push_delivery d SET due_at=now()+interval '60 seconds'
                FROM next WHERE d.id=next.id
                RETURNING d.id,d.subscription_id,d.recruitment_id,d.kind,d.attempts,d.due_at
                """,(rs,n)->new Delivery(rs.getLong(1),rs.getLong(2),rs.getLong(3),
                    rs.getString(4),rs.getInt(5),rs.getTimestamp(6)));
            if(claimed.isEmpty()) return false;
            deliver(claimed.getFirst());
        }
        return true; // Batch limit reached; more due rows may remain.
    }

    private void deliver(Delivery job) {
        var rows=db.queryForList("""
            SELECT s.endpoint,s.p256dh,s.auth,s.revision,r.id AS recruitment_id,r.title,r.recruitment_type,r.response_deadline,r.group_id,g.name,m.id AS recipient_id,m.user_id
            FROM recruitment_push_delivery d
            JOIN recruitment r ON r.id=d.recruitment_id AND r.group_id=d.group_id
            JOIN groups g ON g.id=r.group_id
            JOIN push_subscription s ON s.id=d.subscription_id
            JOIN group_member m ON m.id=s.group_member_id AND m.group_id=r.group_id
            LEFT JOIN user_session us ON us.id=s.user_session_id
            LEFT JOIN notification_push_preference p ON p.member_id=m.id AND p.category='RECRUITMENT'
            WHERE d.id=? AND m.active
              AND r.status='OPEN' AND r.response_deadline>now()
              AND (d.kind<>'FULL' OR (
                  SELECT count(*) FROM recruitment_response rr
                  JOIN group_member gm ON gm.id=rr.member_id AND gm.active
                  WHERE rr.recruitment_id=r.id AND rr.response='PARTICIPATING'
              )>=r.capacity)
              AND (s.user_session_id IS NULL OR us.revoked_at IS NULL)
              AND coalesce(p.enabled,true)
              AND (d.kind<>'UPDATED' OR EXISTS (
                  SELECT 1 FROM recruitment_response rr
                  WHERE rr.recruitment_id=r.id AND rr.member_id=m.id AND rr.response='PARTICIPATING'))
            """,job.id());
        if(rows.isEmpty()) { complete(job); return; }
        Map<String,Object> row=rows.getFirst();
        long recipient=((Number)row.get("recipient_id")).longValue();
        boolean instant="INSTANT".equals(row.get("recruitment_type"));
        String event=instant?"INSTANT_RECRUITMENT":switch(job.kind()) {
            case "CREATED" -> "RECRUITMENT_CREATED";
            case "FULL" -> "RECRUITMENT_FULL";
            default -> "RECRUITMENT_CHANGED";
        };
        if(!rules.mayDeliver(recipient) || !rules.enabled(recipient,event)) { complete(job); return; }
        var quietUntil=rules.quietUntil(recipient,java.time.Instant.now());
        if(quietUntil!=null) {
            db.update("UPDATE recruitment_push_delivery SET due_at=? WHERE id=? AND due_at=?",
                Timestamp.from(quietUntil),job.id(),job.lease());
            return;
        }
        String body=switch(job.kind()) {
            case "CREATED" -> (instant?"새 즉석 모집이 등록됐어요: ":"새 모임 투표가 등록됐어요: ")+row.get("title");
            case "FULL" -> "모임 정원이 모두 찼어요: "+row.get("title");
            default -> "참여 중인 모임의 시작 또는 응답 마감 시간이 변경됐어요: "+row.get("title");
        };
        try {
            var data=new java.util.HashMap<>(PushPayload.of(
                PushTitles.party(row.get("name"),switch(job.kind()) {
                    case "CREATED" -> instant?"새 즉석 모집":"새 모임 투표";
                    case "FULL" -> instant?"즉석 모집 정원 충족":"모임 정원 충족";
                    default -> "모임 일정 변경";
                }),
                body,
                "/groups/"+row.get("group_id")+"/recruitments/"+job.recruitmentId(),
                "recruitment:"+row.get("group_id")+":"+job.kind()+":"+job.id(),
                "FULL".equals(job.kind())?"RECRUITMENT_FULL":event,row.get("group_id"),row.get("name"),row.get("user_id"),recipient
            ));
            int status;
            if(instant){
                var deadline=((Timestamp)row.get("response_deadline")).toInstant();
                var remaining=Duration.between(java.time.Instant.now(),deadline);
                if(remaining.isZero()||remaining.isNegative()){complete(job);return;}
                data.put("expiresAt",Long.toString(deadline.toEpochMilli()));
                int ttl=(int)Math.min(3600,remaining.toSeconds());
                if(ttl<1){complete(job);return;}
                status=gateway.send((String)row.get("endpoint"),(String)row.get("p256dh"),
                    (String)row.get("auth"),json.writeValueAsString(data),ttl);
            }else{
                status=gateway.send((String)row.get("endpoint"),(String)row.get("p256dh"),
                    (String)row.get("auth"),json.writeValueAsString(data));
            }
            if(status==404 || status==410) {
                if (!subscriptions.removeIfCurrent(job.subscriptionId(), ((Number)row.get("revision")).longValue())) retry(job);
            }
            else if(status>=200 && status<300) complete(job);
            else if(status==429 || status>=500) retry(job);
            else {complete(job);log.warn("Recruitment Web Push rejected {} (HTTP {})",job.id(),status);}
        } catch(InterruptedException e) {
            Thread.currentThread().interrupt(); retry(job);
        } catch(Exception e) {
            log.warn("Recruitment Web Push {} failed; retry scheduled",job.id()); retry(job);
        }
    }

    private void complete(Delivery job) {
        db.update("DELETE FROM recruitment_push_delivery WHERE id=? AND due_at=?",job.id(),job.lease());
    }
    private void retry(Delivery job) {
        if(job.attempts()>=2) {complete(job);return;}
        db.update("""
            UPDATE recruitment_push_delivery SET attempts=attempts+1,
                due_at=now()+interval '1 minute'
            WHERE id=? AND due_at=?
            """,job.id(),job.lease());
    }
}
