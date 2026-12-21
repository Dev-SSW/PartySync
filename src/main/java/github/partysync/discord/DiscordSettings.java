package github.partysync.discord;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class DiscordSettings {
    private final JdbcTemplate db;
    private final GroupService groups;
    private final DiscordSecrets secrets;
    public DiscordSettings(JdbcTemplate db,GroupService groups,DiscordSecrets secrets){
        this.db=db;this.groups=groups;this.secrets=secrets;
    }
    public record View(boolean available,boolean connected,boolean plannedEnabled,boolean instantEnabled,String testStatus){}
    public record Update(String webhookUrl,Boolean plannedEnabled,Boolean instantEnabled){
        @Override public String toString(){return "DiscordSettings.Update[redacted]";}
    }
    private void owner(long group,MemberPrincipal principal){
        groups.requireGroupMember(group,principal);
        if(!Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM group_member WHERE id=? AND group_id=? AND active AND role='OWNER')
            """,Boolean.class,principal.groupMemberId(),group)))
            throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","파티장만 Discord 연동을 관리할 수 있습니다.");
    }
    private View view(long group){
        var rows=db.query("""
            SELECT c.planned_enabled,c.instant_enabled,coalesce(d.state,'NONE') AS test_status
            FROM discord_connection c LEFT JOIN discord_delivery d ON d.group_id=c.group_id AND d.source_id=0
            WHERE c.group_id=?
            """,(rs,i)->new View(secrets.available(),true,rs.getBoolean(1),rs.getBoolean(2),rs.getString(3)),group);
        return rows.isEmpty()?new View(secrets.available(),false,true,true,"NONE"):rows.getFirst();
    }
    @Transactional(readOnly=true)
    public View get(long group,MemberPrincipal principal){owner(group,principal);return view(group);}
    @Transactional
    public View update(long group,MemberPrincipal principal,Update request){
        owner(group,principal);
        if(!secrets.available())throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"DISCORD_UNAVAILABLE","Discord 연동이 서버에 설정되지 않았습니다.");
        if(request==null||request.plannedEnabled()==null||request.instantEnabled()==null)
            throw new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST","전송 유형을 선택해 주세요.");
        if(request.webhookUrl()!=null){
            UUID generation=UUID.randomUUID();
            byte[] encrypted=secrets.encrypt(request.webhookUrl(),group,generation);
            // The party lock serializes this change with recruitment writes.
            db.update("DELETE FROM discord_connection WHERE group_id=?",group);
            db.update("""
                INSERT INTO discord_connection(group_id,generation,encrypted_url,planned_enabled,instant_enabled)
                VALUES (?,?,?,?,?)
                """,group,generation,encrypted,request.plannedEnabled(),request.instantEnabled());
        }else{
            int count=db.update("""
                UPDATE discord_connection SET planned_enabled=?,instant_enabled=?,updated_at=now() WHERE group_id=?
                """,request.plannedEnabled(),request.instantEnabled(),group);
            if(count==0)throw new ApiException(HttpStatus.CONFLICT,"DISCORD_NOT_CONNECTED","먼저 웹훅을 연결해 주세요.");
            // Re-enabling affects new creations only; do not publish historic meetings.
            db.update("""
                DELETE FROM discord_delivery WHERE group_id=? AND
                   ((kind='PLANNED' AND NOT ?) OR (kind='INSTANT' AND NOT ?))
                """,group,request.plannedEnabled(),request.instantEnabled());
        }
        return view(group);
    }
    @Transactional
    public void disconnect(long group,MemberPrincipal principal){
        owner(group,principal);db.update("DELETE FROM discord_connection WHERE group_id=?",group);
    }
    @Transactional
    public View test(long group,MemberPrincipal principal){
        owner(group,principal);
        if(!secrets.available()||!view(group).connected())
            throw new ApiException(HttpStatus.CONFLICT,"DISCORD_NOT_CONNECTED","Discord 웹훅을 먼저 연결해 주세요.");
        if(Boolean.TRUE.equals(db.queryForObject("SELECT blocked_until='infinity' FROM discord_connection WHERE group_id=?",Boolean.class,group)))
            throw new ApiException(HttpStatus.CONFLICT,"DISCORD_RATE_LIMITED","Discord 전송 제한을 확인한 후 웹훅을 다시 연결해 주세요.");
        int count=db.update("""
            INSERT INTO discord_delivery(group_id,source_id,generation,kind,title,capacity,participants,meeting_status)
            SELECT group_id,0,generation,'TEST','PartySync Discord 연결 테스트',0,0,'TEST' FROM discord_connection WHERE group_id=?
            ON CONFLICT(group_id,source_id) DO UPDATE SET message_id=NULL,state='PENDING',attempts=0,
                desired_version=discord_delivery.desired_version+1,sent_version=0,due_at=now(),updated_at=now()
            WHERE discord_delivery.state NOT IN ('PENDING','LEASED') AND discord_delivery.updated_at<now()-interval '30 seconds'
            """,group);
        if(count==0)throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"DISCORD_TEST_PENDING","테스트 전송 처리 중이거나 재시도 대기 중입니다.");
        return view(group);
    }
}
