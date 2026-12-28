package github.partysync.support;

import github.partysync.account.AccountPrincipal;
import github.partysync.common.ApiException;
import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.Clock;
import java.time.Instant;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.List;
import java.util.Objects;

/** Account-level suspension checked on every authenticated account/linked-member request. */
@Service
public class AccountModeration {
    private final JdbcTemplate db;
    private final ServiceDesk desk;
    private final Clock clock;
    public AccountModeration(JdbcTemplate db, ServiceDesk desk, Clock clock) {
        this.db=db; this.desk=desk; this.clock=clock;
    }

    public record Member(long userId,String loginId,String createdAt,String lastLoginAt,boolean restricted,Long restrictionId,
                         String reason,String endsAt,long groups,boolean administrator) {}
    public record Restriction(long id,long userId,String loginId,String reason,String details,
                              String createdAt,String endsAt,String liftedAt,String liftedReason) {}
    public record RestrictionInput(@NotNull @Pattern(regexp="ABUSE|SPAM|PRIVACY|SECURITY|OTHER") String reason,
        @NotBlank @Size(min=10,max=500) String details,@Min(1) @Max(30) Integer days) {}
    public record LiftInput(@NotBlank @Size(min=10,max=500) String reason) {}
    public record AppealInput(@NotBlank @Size(min=10,max=4000) String content) {}
    public record Appeal(long ticketId,long restrictionId,long userId,String loginId,String content,
                         String status,String response,String createdAt) {}
    public record Decision(@NotNull @Pattern(regexp="MAINTAIN|SHORTEN|LIFT") String action,
        @NotBlank @Size(min=10,max=500) String reason,@Min(1) @Max(30) Integer days) {}

    private static ApiException forbidden(){return new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","관리자 권한이 없습니다.");}
    private static ApiException bad(){return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST","제재 내용을 확인해 주세요.");}
    private static ApiException missing(){return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","대상을 찾을 수 없습니다.");}
    private static ApiException conflict(){return new ApiException(HttpStatus.CONFLICT,"RESTRICTION_CONFLICT","이미 처리되었거나 현재 제재 상태와 일치하지 않습니다.");}
    private AccountPrincipal admin(Object principal) {
        if(!desk.admin(principal)) throw forbidden();
        return (AccountPrincipal) principal;
    }
    private static String time(Timestamp value){return value==null?null:value.toInstant().toString();}
    private Restriction restriction(ResultSet r,int i) throws SQLException {
        return new Restriction(r.getLong("id"),r.getLong("user_id"),r.getString("login_id"),r.getString("reason"),
            r.getString("details"),time(r.getTimestamp("created_at")),time(r.getTimestamp("ends_at")),
            time(r.getTimestamp("lifted_at")),r.getString("lifted_reason"));
    }
    private Member member(ResultSet r,int i) throws SQLException {
        return new Member(r.getLong("id"),r.getString("login_id"),time(r.getTimestamp("created_at")),
            time(r.getTimestamp("last_login_at")),r.getBoolean("restricted"),r.getObject("restriction_id",Long.class),r.getString("reason"),
            time(r.getTimestamp("ends_at")),r.getLong("party_count"),desk.reservedAdministrator(r.getLong("id")));
    }
    @Transactional(readOnly=true)
    public boolean blocked(Object principal) {
        if(principal instanceof AccountPrincipal account)
            return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM service_account_restriction r WHERE r.user_id=?
                  AND r.lifted_at IS NULL AND (r.ends_at IS NULL OR r.ends_at>now()))
                """,Boolean.class,account.userId()));
        if(principal instanceof MemberPrincipal member)
            return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM group_member m
                  JOIN service_account_restriction r ON r.user_id=m.user_id
                  WHERE m.id=? AND r.lifted_at IS NULL AND (r.ends_at IS NULL OR r.ends_at>now()))
                """,Boolean.class,member.groupMemberId()));
        return false;
    }
    public boolean permittedForRestricted(String method,String path) {
        return ("GET".equals(method) && (path.equals("/api/account/me")
            || path.equals("/api/service/restrictions/me")
            || path.equals("/api/service/tickets") || path.matches("/api/service/tickets/[0-9]+")
            || path.equals("/api/service/notices")))
            || ("POST".equals(method) && (path.equals("/api/service/restrictions/appeal")
                  || path.equals("/api/auth/logout") || path.equals("/api/auth/forget")));
    }
    @Transactional(readOnly=true)
    public Restriction mine(Object principal) {
        if(!(principal instanceof AccountPrincipal a)) throw forbidden();
        List<Restriction> rows=db.query("""
            SELECT r.*,u.login_id FROM service_account_restriction r JOIN user_account u ON u.id=r.user_id
            WHERE r.user_id=? AND r.lifted_at IS NULL
              AND (r.ends_at IS NULL OR r.ends_at>now()) ORDER BY r.id DESC LIMIT 1
            """,this::restriction,a.userId());
        return rows.isEmpty()?null:rows.getFirst();
    }
    @Transactional(readOnly=true)
    public List<Member> members(Object principal,String query,String status) {
        admin(principal);
        if(query!=null && query.length()>32) throw bad();
        if(!List.of("ALL","NORMAL","RESTRICTED").contains(status)) throw bad();
        String term=query==null?"":query.strip();
        if(term.isEmpty()) return db.query("""
            SELECT u.id,u.login_id,u.created_at,COALESCE(x.id IS NOT NULL,false) restricted,
              x.id restriction_id,x.reason,x.ends_at,
              (SELECT count(*) FROM group_member m WHERE m.user_id=u.id AND m.active) party_count,
              (SELECT max(s.created_at) FROM user_session s WHERE s.user_id=u.id) last_login_at
            FROM user_account u LEFT JOIN LATERAL (
                SELECT id,reason,ends_at FROM service_account_restriction r
                WHERE r.user_id=u.id AND r.lifted_at IS NULL
                  AND (r.ends_at IS NULL OR r.ends_at>now()) LIMIT 1
            ) x ON true
            WHERE (?='ALL' OR (?='RESTRICTED' AND x.id IS NOT NULL)
                OR (?='NORMAL' AND x.id IS NULL))
            ORDER BY u.id DESC LIMIT 50
            """,this::member,status,status,status);
        String escaped=term.replace("!","!!").replace("%","!%").replace("_","!_");
        return db.query("""
            SELECT u.id,u.login_id,u.created_at,COALESCE(x.id IS NOT NULL,false) restricted,
              x.id restriction_id,x.reason,x.ends_at,
              (SELECT count(*) FROM group_member m WHERE m.user_id=u.id AND m.active) party_count,
              (SELECT max(s.created_at) FROM user_session s WHERE s.user_id=u.id) last_login_at
            FROM user_account u LEFT JOIN LATERAL (
                SELECT id,reason,ends_at FROM service_account_restriction r
                WHERE r.user_id=u.id AND r.lifted_at IS NULL
                  AND (r.ends_at IS NULL OR r.ends_at>now()) LIMIT 1
            ) x ON true
            WHERE (lower(u.login_id) LIKE ? ESCAPE '!' OR CAST(u.id AS TEXT)=?)
              AND (?='ALL' OR (?='RESTRICTED' AND x.id IS NOT NULL)
                OR (?='NORMAL' AND x.id IS NULL))
            ORDER BY u.id DESC LIMIT 50
            """,this::member,"%"+escaped.toLowerCase(java.util.Locale.ROOT)+"%",term,status,status,status);
    }
    @Transactional(readOnly=true)
    public List<Restriction> history(Object principal,long userId){
        admin(principal);
        return db.query("""
            SELECT r.*,u.login_id FROM service_account_restriction r
            JOIN user_account u ON u.id=r.user_id WHERE r.user_id=? ORDER BY r.id DESC LIMIT 50
            """,this::restriction,userId);
    }
    private void lockUser(long userId){
        if(db.queryForList("SELECT id FROM user_account WHERE id=? FOR UPDATE",Long.class,userId).isEmpty())
            throw missing();
    }
    private void audit(long actor,String action,Long ticketId,String text){
        db.update("INSERT INTO service_audit_log(admin_user_id,action,ticket_id,detail) VALUES (?,?,?,?)",
            actor,action,ticketId,text);
    }
    /** Suppress unsent activity on restriction without deleting push subscriptions or
     * successful delivery/weekly de-duplication receipts. */
    private void suppressPendingPushes(long userId) {
        db.update("""
            DELETE FROM push_delivery d USING push_subscription s,group_member m
            WHERE d.subscription_id=s.id AND s.group_member_id=m.id AND m.user_id=?
            """,userId);
        db.update("""
            DELETE FROM recruitment_push_delivery d USING push_subscription s,group_member m
            WHERE d.subscription_id=s.id AND s.group_member_id=m.id AND m.user_id=?
            """,userId);
        // Preserve already-queued periodic event identities across suspension,
        // including a change in representative device subscription.
        db.update("""
            INSERT INTO suppressed_push_event(user_id,event_key)
            SELECT DISTINCT m.user_id,d.event_key
            FROM engagement_push_delivery d
            JOIN group_member m ON m.id=d.member_id
            WHERE m.user_id=? AND d.sent_at IS NULL
              AND d.kind IN ('START','UNANSWERED_1','UNANSWERED_2','WEEKLY')
            ON CONFLICT(user_id,event_key) DO NOTHING
            """,userId);
        db.update("""
            UPDATE engagement_push_delivery d SET sent_at=now()
            FROM push_subscription s JOIN group_member m ON m.id=s.group_member_id
            WHERE d.subscription_id=s.id AND m.user_id=? AND d.sent_at IS NULL
            """,userId);
    }
    @Transactional
    public Restriction restrict(Object principal,long userId,@Valid RestrictionInput input){
        AccountPrincipal actor=admin(principal);
        if(actor.userId().equals(userId)||desk.reservedAdministrator(userId)) throw forbidden();
        lockUser(userId);
        // An expired row remains historical, but no longer occupies the unique active slot.
        db.update("""
            UPDATE service_account_restriction
            SET lifted_at=now(),lifted_reason='기간 만료'
            WHERE user_id=? AND lifted_at IS NULL AND ends_at<=now()
            """,userId);
        Integer existing=db.queryForObject("""
            SELECT count(*) FROM service_account_restriction WHERE user_id=? AND lifted_at IS NULL
            """,Integer.class,userId);
        if(existing!=null && existing>0) throw conflict();
        Instant end=input.days()==null?null:clock.instant().plus(java.time.Duration.ofDays(input.days()));
        Long id=db.queryForObject("""
            INSERT INTO service_account_restriction(user_id,created_by,reason,details,ends_at)
            VALUES (?,?,?,?,?) RETURNING id
            """,Long.class,userId,actor.userId(),input.reason(),input.details().strip(),
            end==null?null:Timestamp.from(end));
        suppressPendingPushes(userId);
        audit(actor.userId(),"ACCOUNT_RESTRICT",null,"계정 #"+userId+" 제재 #"+id+" ("+input.reason()+")");
        return byId(id);
    }
    private Restriction byId(long id){
        return db.query("""
            SELECT r.*,u.login_id FROM service_account_restriction r
            JOIN user_account u ON u.id=r.user_id WHERE r.id=?
            """,this::restriction,id).stream().findFirst().orElseThrow(AccountModeration::missing);
    }
    @Transactional
    public Restriction lift(Object principal,long restrictionId,@Valid LiftInput input){
        AccountPrincipal actor=admin(principal);
        Restriction before=byId(restrictionId);
        if(desk.reservedAdministrator(before.userId())||actor.userId().equals(before.userId()))throw forbidden();
        lockUser(before.userId());
        int changed=db.update("""
            UPDATE service_account_restriction SET lifted_at=now(),lifted_by=?,lifted_reason=?
            WHERE id=? AND lifted_at IS NULL AND (ends_at IS NULL OR ends_at>now())
            """,actor.userId(),input.reason().strip(),restrictionId);
        if(changed==0) throw conflict();
        audit(actor.userId(),"ACCOUNT_LIFT",null,"계정 #"+before.userId()+" 제재 #"+restrictionId+" 해제");
        return byId(restrictionId);
    }
    @Transactional
    public Long appeal(Object principal,@Valid AppealInput input){
        if(!(principal instanceof AccountPrincipal user)) throw forbidden();
        lockUser(user.userId()); // serialize appeals with restriction changes
        Restriction current=mine(user);
        if(current==null)throw conflict();
        // The ticket body is purged after 90 days. Preserve only an appeal marker
        // on the restriction so the one-appeal-per-restriction rule still holds.
        int claimed=db.update("""
            UPDATE service_account_restriction SET appealed_at=now()
            WHERE id=? AND appealed_at IS NULL
            """,current.id());
        if(claimed!=1)throw conflict();
        Long id=db.queryForObject("""
            INSERT INTO service_ticket(requester_user_id,kind,category,title,content,restriction_id)
            VALUES (?,'INQUIRY','APPEAL','이용 제한 이의제기',?,?) RETURNING id
            """,Long.class,user.userId(),input.content().strip(),current.id());
        return id;
    }
    private Appeal appealRow(ResultSet r,int i) throws SQLException{
        return new Appeal(r.getLong("id"),r.getLong("restriction_id"),r.getLong("user_id"),
          r.getString("login_id"),r.getString("content"),r.getString("status"),
          r.getString("response"),time(r.getTimestamp("created_at")));
    }
    @Transactional(readOnly=true)
    public List<Appeal> appeals(Object principal){
        admin(principal);
        return db.query("""
            SELECT t.id,t.restriction_id,t.content,t.status,t.response,t.created_at,
              r.user_id,u.login_id FROM service_ticket t
            JOIN service_account_restriction r ON r.id=t.restriction_id
            JOIN user_account u ON u.id=r.user_id
            WHERE t.category='APPEAL' ORDER BY t.id DESC LIMIT 100
            """,this::appealRow);
    }
    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public ServiceDesk.AdminPage<Appeal> appealPage(Object principal,int page,int size,boolean pendingOnly){
        admin(principal);
        ServiceDesk.validatePage(page,size);
        String from="""
            FROM service_ticket t JOIN service_account_restriction r ON r.id=t.restriction_id
            JOIN user_account u ON u.id=r.user_id
            WHERE t.category='APPEAL' AND (NOT ? OR t.status IN ('RECEIVED','REVIEWING'))
            """;
        long total=db.queryForObject("SELECT count(*) " + from,Long.class,pendingOnly);
        var rows=db.query("""
            SELECT t.id,t.restriction_id,t.content,t.status,t.response,t.created_at,r.user_id,u.login_id
            """ + from + " ORDER BY t.id DESC LIMIT ? OFFSET ?",this::appealRow,pendingOnly,size,(long)page*size);
        return ServiceDesk.AdminPage.of(rows,page,size,total);
    }
    @Transactional
    public Appeal decide(Object principal,long ticketId,@Valid Decision input){
        AccountPrincipal actor=admin(principal);
        List<Appeal> found=db.query("""
            SELECT t.id,t.restriction_id,t.content,t.status,t.response,t.created_at,
              r.user_id,u.login_id FROM service_ticket t
            JOIN service_account_restriction r ON r.id=t.restriction_id
            JOIN user_account u ON u.id=r.user_id
            WHERE t.id=? AND t.category='APPEAL'
            """,this::appealRow,ticketId);
        if(found.isEmpty())throw missing();
        Appeal appeal=found.getFirst();
        if(desk.reservedAdministrator(appeal.userId())||actor.userId().equals(appeal.userId()))
            throw forbidden();
        lockUser(appeal.userId());
        if(!List.of("RECEIVED","REVIEWING").contains(appeal.status()))throw conflict();
        Restriction restriction=byId(appeal.restrictionId());
        if(!Objects.equals(restriction.userId(),appeal.userId()))throw conflict();
        if(!"MAINTAIN".equals(input.action())){
            if(restriction.liftedAt()!=null || (restriction.endsAt()!=null
                && !Instant.parse(restriction.endsAt()).isAfter(clock.instant())))throw conflict();
            if("LIFT".equals(input.action())){
                db.update("""
                    UPDATE service_account_restriction SET lifted_at=now(),lifted_by=?,lifted_reason=?
                    WHERE id=? AND lifted_at IS NULL
                    """,actor.userId(),input.reason().strip(),restriction.id());
            } else {
                if(input.days()==null)throw bad();
                Instant end=clock.instant().plus(java.time.Duration.ofDays(input.days()));
                if(restriction.endsAt()!=null && !end.isBefore(Instant.parse(restriction.endsAt())))throw bad();
                db.update("UPDATE service_account_restriction SET ends_at=? WHERE id=?",
                    Timestamp.from(end),restriction.id());
            }
        }
        int updated=db.update("""
            UPDATE service_ticket SET status='RESOLVED',response=?,resolved_at=now(),updated_at=now()
            WHERE id=? AND status IN ('RECEIVED','REVIEWING')
            """,input.reason().strip(),ticketId);
        if(updated!=1)throw conflict();
        audit(actor.userId(),"APPEAL_"+input.action(),ticketId,
            "계정 #"+appeal.userId()+" 이의제기 #"+ticketId+" ("+input.action()+")");
        return db.query("""
            SELECT t.id,t.restriction_id,t.content,t.status,t.response,t.created_at,
              r.user_id,u.login_id FROM service_ticket t
            JOIN service_account_restriction r ON r.id=t.restriction_id
            JOIN user_account u ON u.id=r.user_id WHERE t.id=?
            """,this::appealRow,ticketId).getFirst();
    }
}
