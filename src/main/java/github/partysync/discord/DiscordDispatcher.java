package github.partysync.discord;

import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.sql.Timestamp;
import java.util.*;
import java.util.concurrent.*;

@Component
public class DiscordDispatcher {
    private static final int MAX_ATTEMPTS=5;
    private static final DateTimeFormatter TIME=DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.of("Asia/Seoul"));
    private final JdbcTemplate db;
    private final DiscordSecrets secrets;
    private final DiscordTransport transport;
    private final String publicOrigin;
    private final ScheduledExecutorService worker;
    public DiscordDispatcher(JdbcTemplate db,DiscordSecrets secrets,DiscordTransport transport,
                             @Value("${app.discord.public-origin:https://leoan.p-e.kr}") String origin,
                             @Value("${app.discord.dispatch-enabled:true}") boolean enabled){
        this.db=db;this.secrets=secrets;this.transport=transport;
        // Configured by the operator, never by the webhook owner.
        this.publicOrigin=origin;
        if(enabled&&secrets.available()){
            worker=Executors.newSingleThreadScheduledExecutor(r->{Thread t=new Thread(r,"partysync-discord-worker");t.setDaemon(true);return t;});
            worker.scheduleWithFixedDelay(this::sweep,10,5,TimeUnit.SECONDS);
        }else worker=null;
    }
    private void sweep(){
        try {dispatch();} catch(RuntimeException ignored){
            // No sensitive exception/URL logs; expired leases recover on next scan.
        }
    }
    @PreDestroy public void shutdown(){if(worker!=null)worker.shutdownNow();}
    public void dispatch(){
        if(!secrets.available())return;
        // A crash after an initial request may have posted a message. Never repeat it blindly.
        db.update("""
            UPDATE discord_delivery SET state=CASE WHEN message_id IS NULL THEN 'AMBIGUOUS'
                WHEN attempts>=? THEN 'FAILED' ELSE 'PENDING' END,
                retryable_failure=message_id IS NOT NULL AND attempts>=?,
                due_at=now(),lease_token=NULL,lease_until=NULL,updated_at=now()
            WHERE state='LEASED' AND lease_until<now()
            """,MAX_ATTEMPTS,MAX_ATTEMPTS);
        for(int i=0;i<10;i++){
            UUID lease=UUID.randomUUID();
            var jobs=db.queryForList("""
                WITH next AS (
                  SELECT d.group_id,d.source_id FROM discord_delivery d JOIN discord_connection c
                    ON c.group_id=d.group_id AND c.generation=d.generation
                  WHERE d.state='PENDING' AND d.due_at<=now() AND c.blocked_until<=now()
                    AND NOT EXISTS(SELECT 1 FROM discord_delivery running WHERE running.group_id=d.group_id AND running.state='LEASED')
                  ORDER BY d.due_at,d.group_id,d.source_id FOR UPDATE OF c,d SKIP LOCKED LIMIT 1
                )
                UPDATE discord_delivery d SET state='LEASED',lease_token=?,lease_until=now()+interval '90 seconds',
                    attempts=attempts+1,updated_at=now()
                FROM next WHERE d.group_id=next.group_id AND d.source_id=next.source_id
                RETURNING d.*
                """,lease);
            if(jobs.isEmpty())return;
            deliver(jobs.getFirst(),lease);
        }
    }
    private static long number(Map<String,Object> job,String key){return ((Number)job.get(key)).longValue();}
    private void deliver(Map<String,Object> job,UUID lease){
        long group=number(job,"group_id"),source=number(job,"source_id");
        UUID generation=(UUID)job.get("generation");
        // Re-read newest snapshot and verify connection/lease immediately before I/O.
        var latest=db.queryForList("""
            SELECT d.*,c.encrypted_url FROM discord_delivery d JOIN discord_connection c
              ON c.group_id=d.group_id AND c.generation=d.generation
            WHERE d.group_id=? AND d.source_id=? AND d.generation=? AND d.lease_token=?
              AND (d.kind='TEST' OR (d.kind='PLANNED' AND c.planned_enabled) OR (d.kind='INSTANT' AND c.instant_enabled))
            """,group,source,generation,lease);
        if(latest.isEmpty())return;
        var row=latest.getFirst();
        long version=number(row,"desired_version");
        String message=(String)row.get("message_id");
        String status=(String)row.get("meeting_status");
        // A never-posted deleted/expired instant event no longer has a useful call to action.
        if(message==null&&source!=0&&(status.equals("DELETED")||
            ("INSTANT".equals(row.get("kind"))&&((Timestamp)row.get("deadline")).toInstant().isBefore(Instant.now())))){
            finish(group,source,generation,lease,"FAILED",0);return;
        }
        DiscordTransport.Result result;
        try{
            String endpoint=secrets.decrypt((byte[])row.get("encrypted_url"),group,generation);
            result=transport.send(endpoint,message,embed(row));
        }catch(RuntimeException ignored){finish(group,source,generation,lease,"FAILED",0);return;}
        if(result.status()>=200&&result.status()<300&&result.messageId()!=null){
            db.update("""
                UPDATE discord_delivery SET message_id=?,sent_version=?,attempts=0,retryable_failure=false,
                    state=CASE WHEN desired_version>? THEN 'PENDING' ELSE 'IDLE' END,
                    lease_token=NULL,lease_until=NULL,due_at=now(),updated_at=now()
                WHERE group_id=? AND source_id=? AND generation=? AND lease_token=?
                """,result.messageId(),version,version,group,source,generation,lease);
            return;
        }
        int attempts=(int)number(row,"attempts");
        if(result.status()==429){
            long delay=result.retrySeconds();
            // An excessive/unusable Retry-After terminates this delivery, but must
            // never permanently disable unrelated future jobs. Honor normal limits.
            long cooldown=Math.max(1,Math.min(delay,86400));
            db.update("""
                UPDATE discord_connection c SET blocked_until=greatest(c.blocked_until,now()+(? * interval '1 second'))
                WHERE ((c.group_id=? AND c.generation=?) OR (c.group_id<>? AND ?))
                    AND EXISTS (
                        SELECT 1 FROM discord_delivery d
                        WHERE d.group_id=? AND d.source_id=? AND d.generation=? AND d.lease_token=?
                    )
                """,cooldown,group,generation,group,result.global(),group,source,generation,lease);
            if(message!=null && delay<=86400) finishPatchRetry(group,source,generation,lease,version,attempts,cooldown);
            else finish(group,source,generation,lease,attempts<MAX_ATTEMPTS&&delay<=86400?"PENDING":"FAILED",cooldown);
        }else if(message==null&&(result.status()==0||result.status()>=500||(result.status()>=200&&result.status()<300))){
            finish(group,source,generation,lease,"AMBIGUOUS",0);
        }else if(message!=null&&(result.status()==0||result.status()>=500)){
            finishPatchRetry(group,source,generation,lease,version,attempts,Math.min(120,5L<<(attempts-1)));
        }else{
            // 404, 401, 403 and all other terminal responses never recreate the message.
            finish(group,source,generation,lease,"FAILED",0);
        }
    }

    private void finishPatchRetry(long group,long source,UUID generation,UUID lease,long version,int attempts,long delay) {
        boolean exhausted = attempts >= MAX_ATTEMPTS;
        db.update("""
            UPDATE discord_delivery SET state=CASE WHEN desired_version>? OR NOT ? THEN 'PENDING' ELSE 'FAILED' END,
              attempts=CASE WHEN desired_version>? THEN 0 ELSE attempts END,
              retryable_failure=desired_version=? AND ?,due_at=now()+(? * interval '1 second'),
              lease_token=NULL,lease_until=NULL,updated_at=now()
            WHERE group_id=? AND source_id=? AND generation=? AND lease_token=?
            """,version,exhausted,version,version,exhausted,delay,group,source,generation,lease);
    }

    private void finish(long group,long source,UUID generation,UUID lease,String state,long delay){
        db.update("""
            UPDATE discord_delivery SET state=?,retryable_failure=false,due_at=now()+(? * interval '1 second'),
                lease_token=NULL,lease_until=NULL,updated_at=now()
            WHERE group_id=? AND source_id=? AND generation=? AND lease_token=?
            """,state,delay,group,source,generation,lease);
    }
    Map<String,Object> embed(Map<String,Object> row){
        if(number(row,"source_id")==0)return Map.of("title","PartySync Discord 연결 테스트","description","웹훅 연결이 정상적으로 작동합니다.");
        String state=(String)row.get("meeting_status");
        String status=switch(state){
            case "FULL" -> "정원 충족 · 응답 가능";case "FULL_CLOSED" -> "정원 충족 · 투표 마감";case "SUCCESS" -> "모집 성사";case "CONFIRMED" -> "모임 확정";
            case "MANUAL" -> "수동 마감";case "DEADLINE" -> "기한 마감";case "CLOSED" -> "마감";
            case "CANCELLED" -> "모집 중단";case "DELETED" -> "삭제됨";default -> "모집 중";
        };
        boolean instant="INSTANT".equals(row.get("kind"));
        List<Map<String,Object>> fields=new ArrayList<>();
        if(!instant)fields.add(Map.of("name","모임 예정","value",TIME.format(((Timestamp)row.get("starts_at")).toInstant())+" KST","inline",true));
        fields.add(Map.of("name","응답 마감","value",TIME.format(((Timestamp)row.get("deadline")).toInstant())+" KST","inline",true));
        if(!instant)fields.add(Map.of("name","\u200B","value","\u200B","inline",true));
        long participants=number(row,"participants"), capacity=number(row,"capacity");
        int filled=capacity>0?(int)Math.min(10,Math.max(0,Math.floor(10.0*participants/capacity))):0;
        fields.add(Map.of("name","참여 인원  ·  "+participants+" / "+capacity+"명",
            "value","🟩".repeat(filled)+"⬛".repeat(10-filled),"inline",true));
        int color=switch(state){
            case "FULL","FULL_CLOSED","SUCCESS","CONFIRMED" -> 0x23A559;
            case "CLOSED","CANCELLED","DELETED","MANUAL","DEADLINE" -> 0xED4245;
            default -> 0x7757BB;
        };
        String marker=switch(color){
            case 0x23A559 -> "🟢 ";
            case 0xED4245 -> "🔴 ";
            default -> "";
        };
        fields.add(Map.of("name","상태","value",marker+status,"inline",true));
        String title=((String)row.get("title")).replaceAll("[\\p{Cntrl}]"," ").replace("@","＠");
        return Map.of("title",(instant?"즉석 모임 · ":"모임 투표 · ")+title,"fields",fields,
            "url",publicOrigin+"/groups/"+number(row,"group_id")+"/recruitments/"+number(row,"source_id"),
            "description","PartySync에서 모임 상세 확인 및 응답","color",color);
    }
}
