package github.partysync.post;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.notification.InAppNotifications;
import github.partysync.notification.EngagementPushNotifications;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.scheduling.annotation.Scheduled;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class BoardPollService {
    private final JdbcTemplate db;
    private final GroupService groups;
    private final InAppNotifications inbox;
    private final EngagementPushNotifications engagement;
    private final TransactionTemplate writes;

    public BoardPollService(JdbcTemplate db, GroupService groups, InAppNotifications inbox,
                            EngagementPushNotifications engagement,
                            PlatformTransactionManager manager) {
        this.db=db; this.groups=groups; this.inbox=inbox;this.engagement=engagement;
        this.writes=new TransactionTemplate(manager);
    }

    public record Create(String visibility, String selectionMode, OffsetDateTime closesAt,
                         List<String> options, String optionKind) {}
    public record Vote(List<Long> optionIds) {}
    public record Voter(long memberId,String nickname) {}
    public record Option(long optionId,String label,Integer voteCount,List<Voter> voters) {}
    public record Detail(long postId,long authorMemberId,String visibility,String selectionMode,Instant closesAt,
                         boolean closed,boolean resultsVisible,Integer ballotCount,
                         List<Long> myOptionIds,List<Option> options) {}

    private ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_POLL",message);
    }
    private ApiException missing() {
        return new ApiException(HttpStatus.NOT_FOUND,"POLL_NOT_FOUND","투표를 찾을 수 없습니다.");
    }
    private ApiException conflict(String code,String message) {
        return new ApiException(HttpStatus.CONFLICT,code,message);
    }

    private static final class Validated {
        String visibility,mode;
        Instant closesAt;
        List<String> labels;
        Validated(String visibility,String mode,Instant closesAt,List<String> labels) {
            this.visibility=visibility;this.mode=mode;this.closesAt=closesAt;this.labels=labels;
        }
    }
    private Validated validate(Create input) {
        if(input==null || input.visibility()==null || input.selectionMode()==null ||
           !List.of("PUBLIC","ANONYMOUS").contains(input.visibility()) ||
           !List.of("SINGLE","MULTIPLE").contains(input.selectionMode()) ||
           input.closesAt()==null || input.options()==null ||
           input.options().size()<2 || input.options().size()>10)
            throw invalid("공개 범위, 선택 방식, 마감 시각 또는 선택지를 확인하세요.");
        Instant closesAt=input.closesAt().toInstant();
        Instant now=Instant.now();
        if(closesAt.isBefore(now.plusSeconds(2*3600)) || closesAt.isAfter(now.plusSeconds(7L*86400)))
            throw invalid("투표 마감은 지금부터 2시간 이상 7일 이내여야 합니다.");
        List<String> choices=new ArrayList<>();
        Set<String> seen=new HashSet<>();
        for(String value:input.options()) {
            String label=value==null?"":value.strip();
            if(label.isEmpty() || label.length()>100 || !seen.add(label.toLowerCase(Locale.ROOT)))
                throw invalid("선택지는 2~10개여야 하며 비어 있거나 중복될 수 없습니다.");
            choices.add(label);
        }
        if ("date".equals(input.optionKind())) validateDateOptions(choices, closesAt, now);
        else if (input.optionKind()!=null && !"text".equals(input.optionKind()))
            throw invalid("선택지 유형을 확인해 주세요.");
        return new Validated(input.visibility(),input.selectionMode(),closesAt,choices);
    }

    private void validateDateOptions(List<String> choices, Instant closesAt, Instant now) {
        var seoul = ZoneId.of("Asia/Seoul");
        var today = now.atZone(seoul).toLocalDate();
        LocalDate earliest = null;
        for (String label : choices) {
            LocalDate date;
            try {
                date = LocalDate.parse(label);
            } catch (DateTimeParseException exception) {
                throw invalid("날짜 선택지를 확인해 주세요.");
            }
            if (label.length()!=10 || !date.toString().equals(label) || !date.isAfter(today))
                throw invalid("날짜 선택지는 한국시간 기준 내일부터 선택할 수 있습니다.");
            if (earliest == null || date.isBefore(earliest)) earliest = date;
        }
        if (closesAt.isAfter(earliest.atStartOfDay(seoul).minusMinutes(5).toInstant()))
            throw invalid("투표는 가장 이른 선택일 전날 23:55까지 마감해야 합니다.");
    }

    /**
     * Called inside PostService.create's transaction, after the JPA post is flushed.
     * The notification is also committed or rolled back with the post and poll.
     */
    @Transactional(propagation=Propagation.MANDATORY)
    public void createForPost(long groupId,long postId,MemberPrincipal actor,Create input) {
        Validated v=validate(input);
        db.update("""
            INSERT INTO board_poll(post_id,group_id,visibility,selection_mode,closes_at)
            VALUES(?,?,?,?,?)
            """,postId,groupId,v.visibility,v.mode,Timestamp.from(v.closesAt));
        for(int i=0;i<v.labels.size();i++)
            db.update("INSERT INTO board_poll_option(post_id,position,label) VALUES(?,?,?)",
                      postId,i,v.labels.get(i));
        String title=db.queryForObject(
            "SELECT title FROM post WHERE id=? AND group_id=?",String.class,postId,groupId);
        inbox.emit(actor,"BOARD_POLL","새 게시판 투표","새 게시판 투표가 등록됐어요: "+title,
            postId,null,null,null,"board-poll-created:"+postId);
        engagement.enqueueBoardPollCreated(groupId,postId,actor);
    }

    private Map<String,Object> pollRow(long groupId,long postId,boolean lock) {
        var rows=db.queryForList("""
            SELECT bp.*,p.author_id AS poll_author_id FROM board_poll bp
            JOIN post p ON p.id=bp.post_id AND p.group_id=bp.group_id
            WHERE bp.post_id=? AND bp.group_id=?
            """+(lock?" FOR UPDATE OF bp":""),postId,groupId);
        if(rows.isEmpty()) throw missing();
        return rows.getFirst();
    }
    private static Instant time(Object value) { return ((Timestamp)value).toInstant(); }
    private boolean closed(Map<String,Object> row) {
        return !time(row.get("closes_at")).isAfter(Instant.now());
    }

    /** Anonymous voting protects participant identity, not aggregate vote counts. */
    private Detail snapshot(long postId,MemberPrincipal actor,Map<String,Object> row) {
        boolean closed=closed(row);
        boolean anonymous="ANONYMOUS".equals(row.get("visibility"));
        boolean visible=true;
        var mine=db.query("""
            SELECT s.option_id FROM board_poll_selection s
            WHERE s.post_id=? AND s.member_id=? ORDER BY s.option_id
            """,(rs,i)->rs.getLong(1),postId,actor.groupMemberId());
        List<Map<String,Object>> choices=db.queryForList("""
            SELECT o.id,o.label,count(s.option_id) AS votes FROM board_poll_option o
            LEFT JOIN board_poll_selection s ON s.post_id=o.post_id AND s.option_id=o.id
            WHERE o.post_id=? GROUP BY o.id ORDER BY o.position
            """,postId);
        Integer ballots=visible ? db.queryForObject("""
            SELECT count(*) FROM board_poll_ballot WHERE post_id=?
            """,Integer.class,postId) : null;
        Map<Long,List<Voter>> votersByOption = new HashMap<>();
        if (!anonymous) db.query("""
            SELECT s.option_id,gm.id,CASE WHEN gm.active THEN gm.nickname ELSE '탈퇴한 사용자' END AS nickname
            FROM board_poll_selection s JOIN group_member gm ON gm.id=s.member_id
            WHERE s.post_id=? ORDER BY gm.id
            """, (org.springframework.jdbc.core.RowCallbackHandler) rows ->
                votersByOption.computeIfAbsent(rows.getLong(1), ignored -> new ArrayList<>())
                    .add(new Voter(rows.getLong(2), rows.getString(3))), postId);
        List<Option> options=new ArrayList<>();
        for(var choice:choices) {
            long optionId=((Number)choice.get("id")).longValue();
            int count = ((Number) choice.get("votes")).intValue();
            List<Voter> voters = votersByOption.getOrDefault(optionId, List.of());
            options.add(new Option(optionId,(String)choice.get("label"),count,voters));
        }
        return new Detail(postId,((Number)row.get("poll_author_id")).longValue(),(String)row.get("visibility"),(String)row.get("selection_mode"),
            time(row.get("closes_at")),closed,visible,ballots,mine,options);
    }

    @Transactional(readOnly=true, isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Detail get(long groupId,long postId,MemberPrincipal actor) {
        groups.requireGroupMember(groupId,actor);
        return snapshot(postId,actor,pollRow(groupId,postId,false));
    }

    /** Serialized by a poll row lock; updating the same selection is retry safe. */
    @Transactional
    public Detail vote(long groupId,long postId,MemberPrincipal actor,Vote input) {
        groups.requireGroupMember(groupId,actor);
        Map<String,Object> row=pollRow(groupId,postId,true);
        if(closed(row)) throw conflict("POLL_CLOSED","투표가 마감되었습니다.");
        if(input==null || input.optionIds()==null) throw invalid("선택지를 선택해 주세요.");
        LinkedHashSet<Long> desired=new LinkedHashSet<>(input.optionIds());
        if(desired.isEmpty() || desired.size()!=input.optionIds().size() || desired.size()>10 ||
           desired.contains(null) ||
           ("SINGLE".equals(row.get("selection_mode")) && desired.size()!=1))
            throw invalid("선택지 개수 또는 중복 여부를 확인하세요.");
        var validIds=new HashSet<>(db.query("""
            SELECT id FROM board_poll_option WHERE post_id=?
            """,(rs,i)->rs.getLong(1),postId));
        if(!validIds.containsAll(desired)) throw invalid("이 투표에 속하지 않는 선택지가 있습니다.");
        var current=new HashSet<>(db.query("""
            SELECT option_id FROM board_poll_selection WHERE post_id=? AND member_id=?
            """,(rs,i)->rs.getLong(1),postId,actor.groupMemberId()));
        if(current.equals(desired)) return snapshot(postId,actor,row);
        db.update("""
            INSERT INTO board_poll_ballot(post_id,group_id,member_id)
            VALUES(?,?,?)
            ON CONFLICT(post_id,member_id) DO UPDATE SET updated_at=now()
            """,postId,groupId,actor.groupMemberId());
        db.update("DELETE FROM board_poll_selection WHERE post_id=? AND member_id=?",
                  postId,actor.groupMemberId());
        for(Long optionId:desired) db.update("""
            INSERT INTO board_poll_selection(post_id,member_id,option_id) VALUES(?,?,?)
            """,postId,actor.groupMemberId(),optionId);
        return snapshot(postId,actor,row);
    }

    /** A poll author or party owner can close a poll early without exposing anonymous voters. */
    @Transactional
    public Detail close(long groupId,long postId,MemberPrincipal actor) {
        var role=groups.requireCurrentRole(groupId,actor);
        var row=pollRow(groupId,postId,true);
        long authorId=((Number)row.get("poll_author_id")).longValue();
        if (authorId!=actor.groupMemberId() && role!=github.partysync.groupmember.GroupRole.OWNER)
            throw new github.partysync.common.ApiException(org.springframework.http.HttpStatus.FORBIDDEN,
                "FORBIDDEN","투표 작성자 또는 파티장만 종료할 수 있습니다.");
        if (!closed(row)) {
            db.update("UPDATE board_poll SET closes_at=now(),closed_notified_at=now() WHERE post_id=?",postId);
            notifyClosed(postId,groupId);
        }
        return snapshot(postId,actor,pollRow(groupId,postId,false));
    }

    private void notifyClosed(long postId,long groupId) {
        db.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            SELECT gm.id,?,'BOARD_POLL','게시판 투표 마감',
                   '게시판 투표가 마감되었어요. 결과를 확인해 주세요.',?,
                   'board-poll-closed:' || ?
            FROM group_member gm
            WHERE gm.group_id=? AND gm.active AND (
              EXISTS(SELECT 1 FROM post p WHERE p.id=? AND p.author_id=gm.id)
              OR EXISTS(SELECT 1 FROM board_poll_ballot b WHERE b.post_id=? AND b.member_id=gm.id)
            )
            ON CONFLICT(recipient_id,event_key) DO NOTHING
            """,groupId,postId,postId,groupId,postId,postId);
        engagement.enqueueInbox(groupId,"board-poll-closed:"+postId,"POLL_CLOSED");
    }

    @Scheduled(fixedDelay=30000,initialDelay=30000)
    public void notifyExpiredPolls() {
        var ids=db.query("""
            SELECT post_id FROM board_poll WHERE closes_at<=now() AND closed_notified_at IS NULL
            ORDER BY closes_at,post_id LIMIT 100
            """,(rs,i)->rs.getLong(1));
        for(Long id:ids) writes.executeWithoutResult(status->{
            var due=db.queryForList("""
                SELECT post_id,group_id FROM board_poll
                WHERE post_id=? AND closes_at<=now() AND closed_notified_at IS NULL FOR UPDATE
                """,id);
            if(due.isEmpty()) return;
            long groupId=((Number)due.getFirst().get("group_id")).longValue();
            db.update("UPDATE board_poll SET closed_notified_at=now() WHERE post_id=?",id);
            notifyClosed(id,groupId);
        });
    }
}
