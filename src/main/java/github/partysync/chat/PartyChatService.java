package github.partysync.chat;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;

@Service
public class PartyChatService {
    private final JdbcTemplate db;
    private final GroupService groups;

    public PartyChatService(JdbcTemplate db, GroupService groups) {
        this.db=db; this.groups=groups;
    }

    public record Message(long messageId,long groupId,long authorMemberId,String authorNickname,
                          String content,Instant createdAt,String messageType,Long targetPostId) {}
    public record Page(List<Message> content,boolean hasMore,Long nextCursor) {}
    public record Send(String content,UUID clientMessageId) {}
    public record Read(Long messageId) {}
    public record Unread(long count) {}
    public record StateRequest(@jakarta.validation.constraints.NotEmpty @jakarta.validation.constraints.Size(max=200)
        List<@jakarta.validation.constraints.NotNull @jakarta.validation.constraints.Positive Long> messageIds) {}
    public record MessageState(long messageId,String authorNickname) {}

    private ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_CHAT_REQUEST",message);
    }
    private ApiException missing() {
        return new ApiException(HttpStatus.NOT_FOUND,"CHAT_MESSAGE_NOT_FOUND","메시지를 찾을 수 없습니다.");
    }

    private void require(long groupId,MemberPrincipal actor) {
        groups.requireGroupMember(groupId,actor);
    }

    private static Message from(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Message(rs.getLong("id"),rs.getLong("group_id"),
            rs.getLong("sender_member_id"),rs.getString("author_nickname"),
            rs.getString("content"),rs.getTimestamp("created_at").toInstant(),
            rs.getString("message_type"),(Long)rs.getObject("target_post_id"));
    }
    /**
     * Latest and older pages are fetched newest-first, then sent oldest-first
     * to the UI. Delta pages are fetched oldest-first to avoid skipping messages.
     */
    @Transactional(readOnly=true)
    public Page list(long groupId,MemberPrincipal actor,Long before,Long after,int size) {
        require(groupId,actor);
        if(size<1 || size>50 || before!=null&&before<=0 || after!=null&&after<=0 ||
           before!=null && after!=null) throw invalid("조회 범위 또는 커서를 확인하세요.");
        boolean delta=after!=null;
        String sql = """
            SELECT msg.id,msg.group_id,msg.sender_member_id,msg.content,msg.created_at,
              msg.message_type,
              msg.target_post_id,
              CASE WHEN author.active THEN author.nickname ELSE '탈퇴한 사용자' END AS author_nickname
            FROM party_chat_message msg
            JOIN group_member author ON author.id=msg.sender_member_id AND author.group_id=msg.group_id
            WHERE msg.group_id=? AND msg.message_type='USER' AND msg.created_at >= now() - interval '6 months'
            """+(before!=null?" AND msg.id<?":"")+(delta?" AND msg.id>?":"")+
            (delta?" ORDER BY msg.id ASC LIMIT ?":" ORDER BY msg.id DESC LIMIT ?");
        List<Object> values=new ArrayList<>();values.add(groupId);
        if(before!=null) values.add(before);
        if(delta) values.add(after);
        values.add(size+1);
        List<Message> rows=db.query(sql,(rs,i)->from(rs),values.toArray());
        boolean more=rows.size()>size;
        if(more) rows=rows.subList(0,size);
        if(!delta) Collections.reverse(rows);
        Long next=rows.isEmpty()?null:delta?rows.getLast().messageId():rows.getFirst().messageId();
        return new Page(rows,more,next);
    }

    @Transactional(readOnly=true)
    public List<MessageState> messageState(long groupId,MemberPrincipal actor,StateRequest request) {
        require(groupId,actor);
        List<Long> ids=request.messageIds().stream().distinct().toList();
        List<Object> arguments=new ArrayList<>();
        arguments.add(groupId);
        arguments.addAll(ids);
        return db.query("""
            SELECT msg.id,CASE WHEN author.active THEN author.nickname ELSE '탈퇴한 사용자' END AS author_nickname
            FROM party_chat_message msg JOIN group_member author ON author.id=msg.sender_member_id AND author.group_id=msg.group_id
            WHERE msg.group_id=? AND msg.message_type='USER' AND msg.created_at >= now() - interval '6 months'
              AND msg.id IN (%s)
            """.formatted(String.join(",",Collections.nCopies(ids.size(),"?"))),
            (row,index)->new MessageState(row.getLong(1),row.getString(2)),arguments.toArray());
    }

    /**
     * POST is idempotent across client retries. The same UUID with a different
     * body is rejected instead of silently replacing a sent message.
     */
    @Transactional
    public Message send(long groupId,MemberPrincipal actor,Send request) {
        require(groupId,actor);
        if(request==null || request.clientMessageId()==null) throw invalid("메시지 요청 ID가 필요합니다.");
        String content=request.content()==null?"":request.content().strip();
        if(content.isBlank() || content.length()>500)
            throw invalid("메시지는 공백 제외 1~500자까지 입력할 수 있습니다.");
        // requireGroupMember() already locks the party row in a write transaction.
        // All chat sends for one party therefore commit in sequence-ID order,
        // protecting clients that paginate new messages with an after-ID cursor.
        List<Long> inserted=db.query("""
            INSERT INTO party_chat_message(group_id,sender_member_id,content,client_message_id)
            VALUES(?,?,?,?) ON CONFLICT(group_id,sender_member_id,client_message_id) DO NOTHING
            RETURNING id
            """,(rs,i)->rs.getLong(1),groupId,actor.groupMemberId(),content,request.clientMessageId());
        List<Message> stored=db.query("""
            SELECT msg.id,msg.group_id,msg.sender_member_id,msg.content,msg.created_at,
                   msg.message_type,msg.target_post_id,
                   author.nickname AS author_nickname
            FROM party_chat_message msg
            JOIN group_member author ON author.id=msg.sender_member_id
            WHERE msg.group_id=? AND msg.sender_member_id=? AND msg.client_message_id=?
            """,(rs,i)->from(rs),groupId,actor.groupMemberId(),request.clientMessageId());
        if(stored.isEmpty()) throw missing();
        Message row=stored.getFirst();
        if(!row.content().equals(content))
            throw new ApiException(HttpStatus.CONFLICT,"CHAT_IDEMPOTENCY_CONFLICT",
                "같은 요청 ID에 다른 메시지 내용을 사용할 수 없습니다.");
        return row;
    }

    /** Acknowledge only an existing message in the caller's party; cursor is monotonic. */
    @Transactional
    public void markRead(long groupId,MemberPrincipal actor,Read request) {
        require(groupId,actor);
        if(request==null || request.messageId()==null || request.messageId()<1)
            throw invalid("읽은 메시지 ID를 확인하세요.");
        int updated=db.update("""
            INSERT INTO party_chat_read_state(member_id,group_id,last_read_message_id)
            SELECT ?,?,msg.id FROM party_chat_message msg
            WHERE msg.group_id=? AND msg.id=?
            ON CONFLICT(member_id) DO UPDATE SET
                last_read_message_id=greatest(party_chat_read_state.last_read_message_id,
                                              excluded.last_read_message_id),
                updated_at=now()
            """,actor.groupMemberId(),groupId,groupId,request.messageId());
        if(updated==0) throw missing();
    }

    /** Count is lightweight; do not create one in-app notification per message. */
    @Transactional(readOnly=true)
    public Unread unread(long groupId,MemberPrincipal actor) {
        require(groupId,actor);
        long count=db.queryForObject("""
            SELECT count(*) FROM party_chat_message msg
            JOIN party_chat_read_state state ON state.member_id=? AND state.group_id=msg.group_id
            WHERE msg.group_id=? AND msg.message_type='USER'
              AND msg.sender_member_id<>?
              AND msg.id>state.last_read_message_id
              AND msg.created_at >= now() - interval '6 months'
            """,Long.class,actor.groupMemberId(),groupId,actor.groupMemberId());
        return new Unread(count);
    }

    /** Bounded cleanup avoids large locks, and the query immediately hides expired rows. */
    @Scheduled(fixedDelay=900000,initialDelay=900000)
    @Transactional
    public int purgeExpired() {
        return db.update("""
            DELETE FROM party_chat_message WHERE id IN (
                SELECT id FROM party_chat_message
                WHERE created_at < now() - interval '6 months'
                ORDER BY created_at,id LIMIT 500
                FOR UPDATE SKIP LOCKED
            )
            """);
    }
}
