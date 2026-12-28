package github.partysync.support;

import github.partysync.account.AccountPrincipal;
import github.partysync.common.ApiException;
import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.stream.Collectors;

/** Small read/write support API. Permissions are checked on every request, not in the UI. */
@Service
public class ServiceDesk {
    private final JdbcTemplate db;
    private final Set<Long> adminIds;
    public ServiceDesk(JdbcTemplate db, @Value("${PARTYSYNC_ADMIN_USER_IDS:}") String configuredAdminIds) {
        this.db=db;
        this.adminIds=Arrays.stream(configuredAdminIds.split(",")).map(String::trim)
            .filter(s->!s.isEmpty()).map(Long::parseLong).collect(Collectors.toUnmodifiableSet());
    }
    public record Submit(
        @NotBlank @Pattern(regexp="INQUIRY|REPORT|PRIVACY") String kind,
        @NotBlank @Pattern(regexp="ACCOUNT|PARTY|CONTENT|ABUSE|PRIVACY|OTHER|APPEAL") String category,
        @NotBlank @Size(max=120) String title,
        @NotBlank @Size(max=4000) String content,
        Long groupId, String targetType, Long targetId
    ) { }
    public record Ticket(
        long id, String kind, String category, String title, String content, String status,
        Long groupId, String targetType, Long targetId, String response, String createdAt, String updatedAt
    ) { }
    public record TicketPage(List<Ticket> content, int page, int size, long totalElements, boolean hasNext) { }
    public record AdminPage<T>(List<T> content, int page, int size, long totalElements, boolean hasNext) {
        static <T> AdminPage<T> of(List<T> rows,int page,int size,long total) {
            return new AdminPage<>(rows,page,size,total,((long)page+1)*size<total);
        }
    }

    static void validatePage(int page,int size) {
        if(page<0 || size<1 || size>100 || (long)page*size>Integer.MAX_VALUE) throw invalid();
    }
    public record Reply(@NotBlank @Pattern(regexp="RECEIVED|REVIEWING|RESOLVED|REJECTED") String status,
        @Size(max=4000) String response) { }
    public record NoticeInput(@NotBlank @Size(max=120) String title, @NotBlank @Size(max=4000) String content, boolean published) { }
    public record Notice(long id, String title, String content, boolean published, String createdAt) { }
    public record Audit(long id, String action, Long ticketId, String detail, String createdAt) { }

    private static ApiException forbidden() { return new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","접근 권한이 없습니다."); }
    private static ApiException missing() { return new ApiException(HttpStatus.NOT_FOUND,"NOT_FOUND","대상을 찾을 수 없습니다."); }
    private static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST","입력값을 확인해 주세요."); }
    public boolean admin(Object principal) {
        return principal instanceof AccountPrincipal a && adminIds.contains(a.userId());
    }
    public boolean reservedAdministrator(long userId) {return adminIds.contains(userId);}
    private AccountPrincipal requireAdmin(Object principal) {
        if (!admin(principal)) throw forbidden();
        return (AccountPrincipal)principal;
    }
    private boolean owns(Object principal, Long userId, Long memberId) {
        return principal instanceof AccountPrincipal a && userId != null && a.userId().equals(userId)
            || principal instanceof MemberPrincipal m && memberId != null && m.groupMemberId().equals(memberId);
    }
    private Ticket ticket(ResultSet r,int i) throws SQLException {
        return new Ticket(r.getLong("id"),r.getString("kind"),r.getString("category"),
          r.getString("title"),r.getString("content"),r.getString("status"),
          r.getObject("group_id",Long.class),r.getString("target_type"),r.getObject("target_id",Long.class),
          r.getString("response"),r.getTimestamp("created_at").toInstant().toString(),
          r.getTimestamp("updated_at").toInstant().toString());
    }
    private Long user(Object actor) { return actor instanceof AccountPrincipal a ? a.userId():null; }
    private Long member(Object actor) { return actor instanceof MemberPrincipal m ? m.groupMemberId():null; }

    void validateReport(Object principal, Submit req) {
        // General service reports have no target. An account can report service-wide
        // issues, while a guest/member report is scoped to the authenticated party.
        if (req.targetType()==null && req.targetId()==null) {
            if (principal instanceof AccountPrincipal) {
                if (req.groupId()!=null) throw invalid();
            } else if (principal instanceof MemberPrincipal member) {
                if (!Objects.equals(req.groupId(), member.groupId())) throw forbidden();
            } else throw forbidden();
            return;
        }
        // A specific post, comment, message or member must always belong to
        // the caller's authenticated party. Partial target IDs are rejected.
        if (!(principal instanceof MemberPrincipal member)) throw forbidden();
        if (!Objects.equals(req.groupId(), member.groupId()) || req.targetId()==null || req.targetId()<=0
             || req.targetType()==null || !List.of("POST","COMMENT","CHAT","MEMBER").contains(req.targetType())) throw invalid();
        String sql = switch(req.targetType()) {
            case "POST" -> "select count(*) from post where id=? and group_id=?";
            case "COMMENT" -> "select count(*) from post_comment where id=? and group_id=? and not deleted";
            case "CHAT" -> "select count(*) from party_chat_message where id=? and group_id=?";
            case "MEMBER" -> "select count(*) from group_member where id=? and group_id=?";
            default -> throw invalid();
        };
        if (db.queryForObject(sql,Integer.class,req.targetId(),req.groupId()) != 1) throw missing();
    }
    @Transactional
    public Ticket submit(Object principal, @Valid Submit req) {
        if (!(principal instanceof AccountPrincipal) && !(principal instanceof MemberPrincipal)) throw forbidden();
        if ("REPORT".equals(req.kind())) validateReport(principal,req);
        else if (req.targetId()!=null || req.targetType()!=null) throw invalid();
        if ("PRIVACY".equals(req.kind()) && !"PRIVACY".equals(req.category())) throw invalid();
        if ("APPEAL".equals(req.category())) throw invalid(); // appeal must reference an actual restriction
        if (req.kind().equals("REPORT") && !req.category().equals("ABUSE") && !req.category().equals("CONTENT"))
            throw invalid();
        if (principal instanceof MemberPrincipal m && req.groupId()!=null && !req.groupId().equals(m.groupId())) throw forbidden();
        if (principal instanceof AccountPrincipal && req.groupId()!=null) throw invalid();
        if (req.title().isBlank() || req.content().isBlank()) throw invalid();
        Long u=user(principal), m=member(principal);
        // A report submitted with a party member token must remain visible to its
        // linked account after the member leaves and the membership is deidentified.
        if (m != null) {
            Long linkedUser=db.queryForObject("select user_id from group_member where id=?",Long.class,m);
            if (linkedUser!=null) u=linkedUser;
        }
        String rateKey = u != null ? "support-ticket:account:" + u : "support-ticket:member:" + m;
        db.query("select pg_advisory_xact_lock(hashtextextended(?,0))", result -> null, rateKey);
        Integer count=db.queryForObject(
          "select count(*) from service_ticket where created_at > statement_timestamp() - interval '1 hour' and " +
          (u!=null?"requester_user_id=?":"requester_member_id=?"),
          Integer.class,u!=null?u:m);
        if(count!=null && count>=5) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"SUPPORT_RATE_LIMITED","시간당 접수 가능 건수를 초과했습니다.");
        Long id=db.queryForObject("""
          insert into service_ticket(requester_user_id,requester_member_id,group_id,kind,category,title,content,target_type,target_id)
          values(?,?,?,?,?,?,?,?,?) returning id
          """,Long.class,u,m,req.groupId(),req.kind(),req.category(),req.title().strip(),req.content().strip(),req.targetType(),req.targetId());
        return findOwned(principal,id);
    }
    @Transactional(readOnly=true)
    public Ticket findOwned(Object principal, long id) {
        List<Ticket> tickets=principal instanceof AccountPrincipal account
            ? db.query("""
                 select t.* from service_ticket t
                 left join group_member gm on gm.id=t.requester_member_id
                 where t.id=? and (t.requester_user_id=? or gm.user_id=?)
                 """,this::ticket,id,account.userId(),account.userId())
            : principal instanceof MemberPrincipal member
                ? db.query("select * from service_ticket where id=? and requester_member_id=?",
                    this::ticket,id,member.groupMemberId())
                : List.of();
        return tickets.stream().findFirst().orElseThrow(ServiceDesk::missing);
    }
    @Transactional(readOnly=true)
    public List<Ticket> myTickets(Object principal) {
        if (!(principal instanceof AccountPrincipal) && !(principal instanceof MemberPrincipal)) throw forbidden();
        if(principal instanceof AccountPrincipal account)
            return db.query("""
                 select t.* from service_ticket t
                 left join group_member gm on gm.id=t.requester_member_id
                 where t.requester_user_id=? or gm.user_id=?
                 order by t.id desc limit 100
                 """,this::ticket,account.userId(),account.userId());
        return db.query("select * from service_ticket where requester_member_id=? order by id desc limit 100",
                this::ticket,((MemberPrincipal)principal).groupMemberId());
    }
    @Transactional(readOnly=true)
    public List<Ticket> adminTickets(Object principal) {
        requireAdmin(principal);
        // Prioritize unresolved privacy requests even when other reports accumulate.
        return db.query("""
            select * from service_ticket where category <> 'APPEAL'
            order by case when kind='PRIVACY' and status in ('RECEIVED','REVIEWING') then 0 else 1 end,
                     id desc limit 100
            """, this::ticket);
    }
    /** All ordinary inquiries/reports, from every account and party, with bounded pagination. */
    @Transactional(readOnly=true)
    public TicketPage adminTicketsPage(Object principal,int page,int size) {
        requireAdmin(principal);
        validatePage(page,size);
        Long count=db.queryForObject(
            "select count(*) from service_ticket where category <> 'APPEAL'",Long.class);
        long total=count==null?0:count;
        List<Ticket> rows=db.query("""
            select * from service_ticket where category <> 'APPEAL'
            order by case when kind='PRIVACY' and status in ('RECEIVED','REVIEWING') then 0 else 1 end,
                     id desc limit ? offset ?
            """,this::ticket,size,(long)page*size);
        return new TicketPage(rows,page,size,total,((long)page+1)*size<total);
    }
    @Transactional
    public Ticket reply(Object principal,long id,@Valid Reply request) {
        AccountPrincipal admin=requireAdmin(principal);
        var rows=db.queryForList("select kind,category from service_ticket where id=? for update",id);
        if(rows.isEmpty())throw missing();
        var ticket=rows.getFirst();
        if("APPEAL".equals(ticket.get("category")))throw invalid(); // dedicated appeal decision must audit action
        if (request.response()!=null && request.response().isBlank()) throw invalid();
        if ("RESOLVED".equals(request.status()) || "REJECTED".equals(request.status())) {
            if ("PRIVACY".equals(ticket.get("kind")) && (request.response()==null || request.response().isBlank()))
                throw new ApiException(HttpStatus.BAD_REQUEST,"PRIVACY_RESULT_REQUIRED",
                    "개인정보 요청의 처리 결과 또는 반려 사유와 이의제기 방법을 입력해 주세요.");
        }
        int n=db.update("""
            update service_ticket set status=?,response=?,updated_at=now(),
              resolved_at=case when ? in ('RESOLVED','REJECTED') then now() else null end
            where id=?
            """,request.status(),request.response(),request.status(),id);
        if(n!=1)throw missing();
        db.update("insert into service_audit_log(admin_user_id,action,ticket_id,detail) values(?,?,?,?)",
          admin.userId(),"TICKET_UPDATE",id,"상태 변경: "+request.status());
        return db.query("select * from service_ticket where id=?",this::ticket,id).getFirst();
    }
    private Notice notice(ResultSet r,int i) throws SQLException {
        return new Notice(r.getLong("id"),r.getString("title"),r.getString("content"),r.getBoolean("published"),
            r.getTimestamp("created_at").toInstant().toString());
    }
    @Transactional(readOnly=true)
    public List<Notice> notices(boolean includeDraft,Object principal) {
        if (includeDraft) requireAdmin(principal);
        return db.query("select * from service_notice "+(includeDraft?"":"where published=true ")+"order by id desc limit 50",this::notice);
    }
    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public AdminPage<Notice> noticePage(Object principal,int page,int size) {
        requireAdmin(principal);
        validatePage(page,size);
        long total=db.queryForObject("select count(*) from service_notice",Long.class);
        var rows=db.query("select * from service_notice order by id desc limit ? offset ?",this::notice,size,(long)page*size);
        return AdminPage.of(rows,page,size,total);
    }
    @Transactional
    public Notice saveNotice(Object principal, @Valid NoticeInput request) {
        AccountPrincipal admin=requireAdmin(principal);
        Long id=db.queryForObject(
            "insert into service_notice(title,content,published,created_by) values(?,?,?,?) returning id",
            Long.class,request.title().strip(),request.content().strip(),request.published(),admin.userId());
        db.update("insert into service_audit_log(admin_user_id,action,detail) values(?,?,?)",
            admin.userId(),"NOTICE_CREATE","공지 ID: "+id);
        return db.query("select * from service_notice where id=?",this::notice,id).getFirst();
    }
    @Transactional
    public Notice updateNotice(Object principal,long id,@Valid NoticeInput input) {
        AccountPrincipal admin=requireAdmin(principal);
        if(db.update("UPDATE service_notice SET title=?,content=?,published=? WHERE id=?",
            input.title().strip(),input.content().strip(),input.published(),id)==0)throw missing();
        db.update("insert into service_audit_log(admin_user_id,action,detail) values(?,?,?)",
            admin.userId(),"NOTICE_UPDATE","공지 ID: "+id);
        return db.query("select * from service_notice where id=?",this::notice,id).getFirst();
    }
    @Transactional
    public void deleteNotice(Object principal,long id) {
        AccountPrincipal admin=requireAdmin(principal);
        if(db.update("DELETE FROM service_notice WHERE id=?",id)==0)throw missing();
        db.update("insert into service_audit_log(admin_user_id,action,detail) values(?,?,?)",
            admin.userId(),"NOTICE_DELETE","공지 ID: "+id);
    }
    @Transactional(readOnly=true)
    public List<Audit> audit(Object principal) {
        requireAdmin(principal);
        return db.query("select * from service_audit_log order by id desc limit 100",(r,i)->
            new Audit(r.getLong("id"),r.getString("action"),r.getObject("ticket_id",Long.class),
              r.getString("detail"),r.getTimestamp("created_at").toInstant().toString()));
    }
}
