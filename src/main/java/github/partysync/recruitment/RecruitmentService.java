package github.partysync.recruitment;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.notification.InAppNotifications;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.HexFormat;

@Service
public class RecruitmentService {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(RecruitmentService.class);
    private final RecruitmentSettlement settlement;
    private final github.partysync.discord.DiscordOutbox discord;
    private final JdbcTemplate db;
    private final GroupService groups;
    private final InAppNotifications inbox;
    private final TransactionTemplate transactions;
    private final RecruitmentPushNotifications push;
    private final github.partysync.notification.EngagementPushNotifications engagement;

    public RecruitmentService(JdbcTemplate db, GroupService groups, InAppNotifications inbox,
                              PlatformTransactionManager transactionManager, RecruitmentPushNotifications push,
            github.partysync.notification.EngagementPushNotifications engagement, RecruitmentSettlement settlement, github.partysync.discord.DiscordOutbox discord) {
        this.discord=discord;
        this.engagement=engagement;
        this.settlement=settlement;
        this.db = db;
        this.groups = groups;
        this.inbox = inbox;
        this.transactions = new TransactionTemplate(transactionManager);
        this.push = push;
    }

    public enum Response { PARTICIPATING, DECLINED, UNDECIDED }
    public record Create(String title, String description, OffsetDateTime startsAt,
                         Integer capacity, OffsetDateTime responseDeadline) {}
    public record InstantCreate(String title,String description,Integer capacity,Integer durationMinutes) {}
    public record Edit(String title, String description, OffsetDateTime startsAt,
                       Integer capacity, OffsetDateTime responseDeadline, Long version) {}
    public record Vote(Response response) {}
    public record Participant(long memberId, String nickname) {}
    public record Detail(long recruitmentId, long groupId, long authorMemberId, String authorNickname,
                         String title, String description, Instant startsAt, Instant responseDeadline,
                         int capacity, int participatingCount, int availableSeats, String status,
                         Response myResponse, List<Participant> participants, long version,
                         Instant createdAt, Instant updatedAt, String closeReason, Map<Response, Integer> responseCounts,
                         Map<Response, List<Participant>> responseMembers, String recruitmentType) {}
    public record HomeMeetings(List<Detail> ongoing,List<Detail> upcoming,List<Detail> instant,long monthlySuccess,Instant serverTime) {}
    public record CalendarDay(LocalDate date,long count,List<Detail> meetings) {}
    public record Page(List<Detail> content, int page, int size, long totalElements, boolean hasNext) {}
    private record Fields(String title, String description, Instant start, Instant deadline, int capacity) {}

    private Fields valid(String title, String description, OffsetDateTime start,
                         Integer capacity, OffsetDateTime deadline) {
        String name = title == null ? "" : title.strip();
        String body = description == null ? "" : description.strip();
        if (name.isEmpty() || name.length() > 200 || body.length() > 2000 ||
            start == null || deadline == null || capacity == null ||
            capacity < 1 || capacity > 100 ||
            deadline.toInstant().isAfter(start.toInstant())) {
            throw bad("제목, 인원, 모임 시작과 응답 마감 시각을 확인하세요.");
        }
        return new Fields(name, body, start.toInstant(), deadline.toInstant(), capacity);
    }

    private void validatePlannedDeadline(Fields fields, Instant now) {
        if (fields.deadline().isBefore(now.plus(2, ChronoUnit.HOURS))
            || fields.deadline().isAfter(now.plus(7, ChronoUnit.DAYS))
            || fields.deadline().isAfter(fields.start().minus(2, ChronoUnit.HOURS))) {
            throw bad("응답 마감은 지금부터 2시간 이상 7일 이내이며 모임 시작 2시간 전까지여야 합니다.");
        }
    }

    private void validateFuture(Fields fields, Instant now) {
        if (!fields.deadline().isAfter(now) || !fields.start().isAfter(now)) {
            throw bad("제목, 인원, 모임 시작과 응답 마감 시각을 확인하세요.");
        }
    }

    private ApiException bad(String message) { return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST",message); }
    private ApiException missing() { return new ApiException(HttpStatus.NOT_FOUND,"RECRUITMENT_NOT_FOUND","모임을 찾을 수 없습니다."); }
    private ApiException conflict(String code, String message) { return new ApiException(HttpStatus.CONFLICT,code,message); }
    private static Timestamp stamp(Instant date) { return Timestamp.from(date); }

    private Map<String,Object> one(long groupId, long id, boolean lock) {
        var list = db.queryForList("""
            SELECT r.*,m.nickname AS author_nickname FROM recruitment r
            JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
            WHERE r.group_id=? AND r.id=?
            """ + (lock ? " FOR UPDATE OF r" : ""), groupId, id);
        if (list.isEmpty()) throw missing();
        return list.getFirst();
    }
    private static long lng(Object value) { return ((Number)value).longValue(); }
    private static int integer(Object value) { return ((Number)value).intValue(); }
    private static Instant instant(Object value) { return ((Timestamp)value).toInstant(); }
    private String status(Map<String,Object> row, int count) {
        if (!"OPEN".equals(row.get("status")) || !instant(row.get("response_deadline")).isAfter(Instant.now())) return "CLOSED";
        return count >= integer(row.get("capacity")) ? "FULL" : "OPEN";
    }

    private record ResponseRow(long id, Response response, Participant participant) {}
    private List<Detail> detailsFrom(List<Map<String,Object>> rows, MemberPrincipal principal) {
        if(rows.isEmpty())return List.of();
        var ids=rows.stream().map(row->lng(row.get("id"))).toList();
        var placeholders=String.join(",",Collections.nCopies(ids.size(),"?"));
        Map<Long,List<ResponseRow>> byId=new HashMap<>();
        db.query("""
            SELECT rr.recruitment_id,rr.response,gm.id,gm.nickname
            FROM recruitment_response rr
            JOIN group_member gm ON gm.id=rr.member_id AND gm.group_id=rr.group_id AND gm.active
            WHERE rr.recruitment_id IN (
            """+placeholders+") ORDER BY rr.confirmed_at,rr.member_id",rs->{
                long id=rs.getLong("recruitment_id");
                byId.computeIfAbsent(id,ignored->new ArrayList<>()).add(new ResponseRow(id,
                    Response.valueOf(rs.getString("response")),new Participant(rs.getLong("id"),rs.getString("nickname"))));
            },ids.toArray());
        return rows.stream().map(row->detailFrom(row,principal,byId.getOrDefault(lng(row.get("id")),List.of()))).toList();
    }
    private Detail detailFrom(Map<String,Object> row, MemberPrincipal principal) {
        return detailsFrom(List.of(row),principal).getFirst();
    }
    private Detail detailFrom(Map<String,Object> row, MemberPrincipal principal,List<ResponseRow> responses) {
        long id=lng(row.get("id"));
        Map<Response,List<Participant>> responseMembers=new EnumMap<>(Response.class);
        for(Response response:Response.values())responseMembers.put(response,new ArrayList<>());
        Response own=null;
        for(var response:responses){
            responseMembers.get(response.response()).add(response.participant());
            if(response.participant().memberId()==principal.groupMemberId())own=response.response();
        }
        Map<Response,Integer> responseCounts=new EnumMap<>(Response.class);
        for(var response:Response.values()){
            String column=switch(response){
                case PARTICIPATING -> "final_participating_count";
                case DECLINED -> "final_declined_count";
                case UNDECIDED -> "final_undecided_count";
            };
            Object snapshot=row.get(column);
            responseCounts.put(response,snapshot==null?responseMembers.get(response).size():integer(snapshot));
        }
        List<Participant> participants=responseMembers.get(Response.PARTICIPATING);
        int count=responseCounts.get(Response.PARTICIPATING);
        String closeReason = null;
        if ("CLOSED".equals(status(row, count))) {
            // Closed rows cannot be edited: updated_at records the close transition.
            // The scheduler runs at or after the deadline; an earlier close is manual.
            closeReason = Boolean.TRUE.equals(row.get("manually_confirmed"))?"CONFIRMED":Boolean.TRUE.equals(row.get("cancelled"))?"CANCELLED":"CLOSED".equals(row.get("status"))
                && instant(row.get("updated_at")).isBefore(instant(row.get("response_deadline")))
                ? "MANUAL" : "DEADLINE";
        }
        int capacity=integer(row.get("capacity"));
        return new Detail(id,lng(row.get("group_id")),lng(row.get("author_member_id")),
            (String)row.get("author_nickname"),(String)row.get("title"),(String)row.get("description"),
            instant(row.get("starts_at")),instant(row.get("response_deadline")),capacity,count,
            Math.max(0,capacity-count),status(row,count),own,
            participants,lng(row.get("version")),instant(row.get("created_at")),instant(row.get("updated_at")),
            closeReason,Collections.unmodifiableMap(responseCounts),Collections.unmodifiableMap(responseMembers),(String)row.get("recruitment_type"));
    }

    @Transactional(readOnly=true)
    public Detail get(long groupId,long id,MemberPrincipal principal) {
        groups.requireGroupMember(groupId,principal);
        return detailFrom(one(groupId,id,false),principal);
    }
    @Transactional(readOnly=true)
    public Page list(long groupId,MemberPrincipal principal,String filter,int page,int size) {
        return list(groupId,principal,filter,page,size,null);
    }

    /** Optional date filters select the chosen calendar day in Asia/Seoul. */
    @Transactional(readOnly=true)
    public Page list(long groupId,MemberPrincipal principal,String filter,int page,int size,LocalDate date) {
        groups.requireGroupMember(groupId,principal);
        if(page<0 || size<1 || size>50 || (long)page*size>Integer.MAX_VALUE
           || (filter!=null && !filter.equals("OPEN") && !filter.equals("CLOSED") && !filter.equals("UPCOMING") && !filter.equals("PAST"))) throw bad("조회 범위를 확인하세요.");
        String condition=filter==null?"":switch(filter){
            case "OPEN" -> " AND r.status='OPEN' AND r.response_deadline>now()";
            case "UPCOMING" -> " AND ("+UPCOMING+")";
            case "PAST" -> " AND (r.status<>'OPEN' OR r.response_deadline<=now()) AND NOT ("+UPCOMING+")";
            default -> " AND (r.status<>'OPEN' OR r.response_deadline<=now())";
        };
        condition+=" AND r.recruitment_type='PLANNED'";
        List<Object> values=new ArrayList<>();
        values.add(groupId);
        if(date!=null) {
            condition+=" AND r.starts_at>=? AND r.starts_at<?";
            var zone=ZoneId.of("Asia/Seoul");
            values.add(date.atStartOfDay(zone).toOffsetDateTime());
            values.add(date.plusDays(1).atStartOfDay(zone).toOffsetDateTime());
        }
        long total=db.queryForObject("SELECT count(*) FROM recruitment r WHERE r.group_id=?"+condition,
            Long.class,values.toArray());
        List<Object> paged=new ArrayList<>(values);
        paged.add(size);
        paged.add((long)page*size);
        var rows=db.queryForList("""
            SELECT r.*,m.nickname AS author_nickname FROM recruitment r
            JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
            WHERE r.group_id=?
            """ +condition+("UPCOMING".equals(filter)?" ORDER BY r.starts_at ASC,r.id ASC":" ORDER BY r.starts_at DESC,r.id DESC")+" LIMIT ? OFFSET ?",
            paged.toArray());
        return new Page(detailsFrom(rows,principal),page,size,total,
                        ((long)page+1)*size<total);
    }

    // Historical records remain visible without retroactively inventing success ledger entries.
    // A full planned meeting is upcoming after either manual closure or its deadline.
    private static final String UPCOMING="""
        r.recruitment_type='PLANNED' AND r.starts_at>now() AND NOT r.cancelled
        AND (r.status='CLOSED' OR r.response_deadline<=now())
        AND (EXISTS(SELECT 1 FROM recruitment_success s WHERE s.source_id=r.id)
          OR COALESCE(r.final_participating_count, (SELECT count(*) FROM recruitment_response rr JOIN group_member m
             ON m.id=rr.member_id AND m.group_id=rr.group_id AND m.active
             WHERE rr.recruitment_id=r.id AND rr.response='PARTICIPATING'))>=r.capacity)
        """;

    @Transactional(readOnly=true)
    public HomeMeetings home(long groupId,MemberPrincipal principal) {
        groups.requireGroupMember(groupId,principal);
        var ongoing=db.queryForList("""
            SELECT r.*,m.nickname AS author_nickname FROM recruitment r
            JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
            WHERE r.group_id=? AND r.recruitment_type='PLANNED' AND r.status='OPEN' AND r.response_deadline>now()
            ORDER BY EXISTS(SELECT 1 FROM recruitment_response rr WHERE rr.recruitment_id=r.id AND rr.member_id=?),
                     r.response_deadline,r.id LIMIT 2
            """,groupId,principal.groupMemberId());
        var upcoming=db.queryForList("""
            SELECT r.*,m.nickname AS author_nickname FROM recruitment r
            JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
            WHERE r.group_id=? AND r.recruitment_type='PLANNED' AND
            """+UPCOMING+" ORDER BY r.starts_at,r.id LIMIT 2",groupId);
        var instant=db.queryForList("""
            SELECT r.*,m.nickname AS author_nickname FROM recruitment r
            JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
            WHERE r.group_id=? AND r.recruitment_type='INSTANT' AND r.status='OPEN' AND r.response_deadline>now()
            ORDER BY r.response_deadline,r.id LIMIT 50
            """,groupId);
        return new HomeMeetings(detailsFrom(ongoing,principal),detailsFrom(upcoming,principal),
            detailsFrom(instant,principal),settlement.monthly(groupId),Instant.now());
    }

    @Transactional(readOnly=true)
    public List<CalendarDay> calendar(long groupId,MemberPrincipal principal,LocalDate from,LocalDate to) {
        groups.requireGroupMember(groupId,principal);
        if(from==null||to==null||from.isAfter(to)||java.time.temporal.ChronoUnit.DAYS.between(from,to)>41)
            throw bad("캘린더 조회 범위를 확인하세요.");
        var zone=ZoneId.of("Asia/Seoul");
        var rows=db.queryForList("""
                SELECT r.*,m.nickname AS author_nickname,(r.starts_at AT TIME ZONE 'Asia/Seoul')::date AS calendar_date
                FROM recruitment r JOIN group_member m ON m.id=r.author_member_id AND m.group_id=r.group_id
                WHERE r.group_id=? AND r.recruitment_type='PLANNED' AND r.starts_at>=? AND r.starts_at<?
                  AND NOT r.cancelled
                  AND (r.manually_confirmed OR COALESCE(r.final_participating_count, (
                    SELECT count(*) FROM recruitment_response rr
                    JOIN group_member active ON active.id=rr.member_id AND active.group_id=rr.group_id AND active.active
                    WHERE rr.recruitment_id=r.id AND rr.response='PARTICIPATING'
                  ))>=r.capacity)
                ORDER BY calendar_date,r.starts_at,r.id
            """,groupId,from.atStartOfDay(zone).toOffsetDateTime(),to.plusDays(1).atStartOfDay(zone).toOffsetDateTime());
        var details=detailsFrom(rows,principal);
        Map<LocalDate,List<Detail>> byDate=new LinkedHashMap<>();
        for(int i=0;i<rows.size();i++){
            LocalDate date=((java.sql.Date)rows.get(i).get("calendar_date")).toLocalDate();
            byDate.computeIfAbsent(date,ignored->new ArrayList<>()).add(details.get(i));
        }
        return byDate.entrySet().stream().map(e->new CalendarDay(e.getKey(),e.getValue().size(),e.getValue())).toList();
    }

    /** Creation retries use an explicit client event UUID and immutable payload fingerprint. */
    @Transactional
    public Detail create(long groupId, MemberPrincipal principal, String idempotencyKey, Create request) {
        groups.requireGroupMember(groupId,principal);
        Fields f=valid(request.title(),request.description(),request.startsAt(),request.capacity(),request.responseDeadline());
        UUID key;
        try { key=UUID.fromString(idempotencyKey); }
        catch (RuntimeException exception) { throw bad("Idempotency-Key는 UUID여야 합니다."); }
        String payload=f.title()+"\u0000"+f.description()+"\u0000"+f.start()+"\u0000"+f.deadline()+"\u0000"+f.capacity();
        String fingerprint=hash(payload);
        var previous=db.queryForList("""
            SELECT id,payload_hash FROM recruitment
            WHERE group_id=? AND author_member_id=? AND idempotency_key=?
            """,groupId,principal.groupMemberId(),key);
        if(!previous.isEmpty()) {
            if(!fingerprint.equals(previous.getFirst().get("payload_hash")))
                throw conflict("IDEMPOTENCY_CONFLICT","다른 내용에 동일한 요청 ID를 사용할 수 없습니다.");
            return get(groupId,lng(previous.getFirst().get("id")),principal);
        }
        Instant now=Instant.now();
        validateFuture(f,now);
        validatePlannedDeadline(f,now);
        var inserted=db.query("""
            INSERT INTO recruitment(group_id,author_member_id,title,description,starts_at,response_deadline,
                                    capacity,idempotency_key,payload_hash)
            VALUES (?,?,?,?,?,?,?,?,?)
            ON CONFLICT(group_id,author_member_id,idempotency_key) DO NOTHING
            RETURNING id
            """,(rs,i)->rs.getLong(1),groupId,principal.groupMemberId(),f.title(),f.description(),
            stamp(f.start()),stamp(f.deadline()),f.capacity(),key,fingerprint);
        long id;
        if(inserted.isEmpty()) {
            previous=db.queryForList("""
                SELECT id,payload_hash FROM recruitment
                WHERE group_id=? AND author_member_id=? AND idempotency_key=?
                """,groupId,principal.groupMemberId(),key);
            if(previous.isEmpty() || !fingerprint.equals(previous.getFirst().get("payload_hash")))
                throw conflict("IDEMPOTENCY_CONFLICT","다른 내용에 동일한 요청 ID를 사용할 수 없습니다.");
            id=lng(previous.getFirst().get("id"));
        } else {
            id=inserted.getFirst();
            inbox.emit(principal,"RECRUITMENT","새 모임 모집",
                principal.nickname()+"님이 새 모임을 모집해요: "+f.title(),
                id,null,null,null,"recruitment-created:"+id);
            push.enqueue(groupId,id,principal,"recruitment-created:"+id,"CREATED",null);
            discord.created(id);
        }
        return get(groupId,id,principal);
    }
    /** Immediate recruitment uses the same response/locking domain; start is not a calendar event. */
    @Transactional
    public Detail createInstant(long groupId,MemberPrincipal principal,String idempotencyKey,InstantCreate request) {
        groups.requireGroupMember(groupId,principal);
        UUID key;
        try {key=UUID.fromString(idempotencyKey);}catch(RuntimeException e){throw bad("Idempotency-Key는 UUID여야 합니다.");}
        String title=request.title()==null?"":request.title().strip();
        String body=request.description()==null?"":request.description().strip();
        Integer duration=request.durationMinutes(),capacity=request.capacity();
        if(title.isEmpty()||title.length()>200||body.length()>2000||duration==null||
            !List.of(15,30,60).contains(duration)||capacity==null||capacity<2||capacity>100)
            throw bad("제목, 모집 인원과 마감 시간을 확인해 주세요.");
        String fingerprint=hash("INSTANT\u0000"+title+"\u0000"+body+"\u0000"+capacity+"\u0000"+duration);
        var previous=db.queryForList("""
            SELECT id,payload_hash FROM recruitment WHERE group_id=? AND author_member_id=? AND idempotency_key=?
            """,groupId,principal.groupMemberId(),key);
        if(!previous.isEmpty()){
            if(!fingerprint.equals(previous.getFirst().get("payload_hash")))throw conflict("IDEMPOTENCY_CONFLICT","다른 내용에 동일한 요청 ID를 사용할 수 없습니다.");
            return get(groupId,lng(previous.getFirst().get("id")),principal);
        }
        int members=db.queryForObject("SELECT count(*) FROM group_member WHERE group_id=? AND active",Integer.class,groupId);
        if(capacity>members)throw bad("정원은 현재 파티원 수 이하여야 합니다.");
        Instant now=Instant.now(),deadline=now.plusSeconds(duration*60L);
        var zone=ZoneId.of("Asia/Seoul");
        if(!now.atZone(zone).toLocalDate().equals(deadline.atZone(zone).toLocalDate()))throw bad("즉석 모집은 자정을 넘길 수 없습니다.");
        long id=db.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,description,starts_at,response_deadline,capacity,idempotency_key,payload_hash,recruitment_type)
            VALUES (?,?,?,?,?,?,?,?,?,'INSTANT') RETURNING id
            """,Long.class,groupId,principal.groupMemberId(),title,body,stamp(deadline),stamp(deadline),capacity,key,fingerprint);
        db.update("""
            INSERT INTO recruitment_response(recruitment_id,group_id,member_id,response,confirmed_at)
            VALUES (?,?,?,'PARTICIPATING',clock_timestamp())
            """,id,groupId,principal.groupMemberId());
        inbox.emit(principal,"RECRUITMENT","새 즉석 모임 모집",principal.nickname()+"님이 즉석 모임을 모집해요: "+title,
            id,null,null,null,"recruitment-created:"+id);
        push.enqueue(groupId,id,principal,"recruitment-created:"+id,"CREATED",null);
        discord.created(id);
        return get(groupId,id,principal);
    }

    private static String hash(String text) {
        try {
            byte[] data=MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(data);
        } catch(NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    @Transactional
    public Detail vote(long groupId,long id,MemberPrincipal principal, Response value) {
        groups.requireGroupMember(groupId,principal);
        if(value==null) throw bad("참여 상태를 선택해 주세요.");
        Map<String,Object> row=one(groupId,id,true);
        if(!"OPEN".equals(row.get("status")) ||
           !instant(row.get("response_deadline")).isAfter(Instant.now()))
            throw conflict("RECRUITMENT_CLOSED","응답이 마감된 모임입니다.");
        if("INSTANT".equals(row.get("recruitment_type")) && (value==Response.UNDECIDED ||
            (lng(row.get("author_member_id"))==principal.groupMemberId()&&value!=Response.PARTICIPATING)))
            throw bad("즉석 모집은 합류 또는 참여 취소만 가능하며 작성자는 모집을 중단할 수 있습니다.");
        var existing=db.query("""
            select response from recruitment_response where recruitment_id=? and member_id=?
            """,(rs,i)->Response.valueOf(rs.getString(1)),id,principal.groupMemberId());
        if(!existing.isEmpty() && existing.getFirst()==value) return detailFrom(row,principal);
        int count=db.queryForObject("""
            select count(*) from recruitment_response rr
            join group_member gm on gm.id=rr.member_id AND gm.group_id=rr.group_id AND gm.active
            where rr.recruitment_id=? and rr.response='PARTICIPATING'
            """,Integer.class,id);
        if(value==Response.PARTICIPATING && count>=integer(row.get("capacity")))
            throw conflict("RECRUITMENT_FULL","모집 정원이 모두 찼습니다.");
        db.update("""
            INSERT INTO recruitment_response(recruitment_id,group_id,member_id,response,confirmed_at)
            VALUES (?,?,?,?,CASE WHEN ?='PARTICIPATING' THEN clock_timestamp() ELSE NULL END)
            ON CONFLICT(recruitment_id,member_id) DO UPDATE
            SET response=excluded.response,confirmed_at=excluded.confirmed_at,updated_at=now()
            """,id,groupId,principal.groupMemberId(),value.name(),value.name());
        db.update("UPDATE recruitment SET version=version+1,updated_at=now() WHERE id=?",id);
        if(value==Response.PARTICIPATING && count+1==integer(row.get("capacity")))
            notifyFull(id,groupId,principal,(String)row.get("title"));
        discord.changed(id);
        return get(groupId,id,principal);
    }

    @Transactional
    public Detail edit(long groupId,long id,MemberPrincipal principal, Edit request) {
        groups.requireGroupMember(groupId,principal);
        Map<String,Object> row=one(groupId,id,true);
        if(lng(row.get("author_member_id"))!=principal.groupMemberId())
            throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","작성자만 수정할 수 있습니다.");
        if(!"OPEN".equals(row.get("status")) ||
           !instant(row.get("response_deadline")).isAfter(Instant.now()))
            throw conflict("RECRUITMENT_CLOSED","마감된 모임은 수정할 수 없습니다.");
        if("INSTANT".equals(row.get("recruitment_type")))throw bad("즉석 모집은 수정할 수 없습니다.");
        if(request.version()==null || request.version()!=lng(row.get("version")))
            throw conflict("VERSION_CONFLICT","최신 모임 정보를 다시 확인해 주세요.");
        Fields f=valid(request.title(),request.description(),request.startsAt(),
                       request.capacity(),request.responseDeadline());
        validateFuture(f,Instant.now());
        int count=db.queryForObject("""
            select count(*) from recruitment_response rr
            join group_member gm on gm.id=rr.member_id AND gm.group_id=rr.group_id AND gm.active
            where rr.recruitment_id=? and rr.response='PARTICIPATING'
            """,Integer.class,id);
        if(f.capacity()<count) throw conflict("CAPACITY_CONFLICT","현재 참여 인원보다 정원을 줄일 수 없습니다.");
        boolean scheduleChanged=!f.start().equals(instant(row.get("starts_at")));
        boolean deadlineChanged=!f.deadline().equals(instant(row.get("response_deadline")));
        if(scheduleChanged || deadlineChanged) validatePlannedDeadline(f,Instant.now());
        boolean changed=!(f.title().equals(row.get("title")) && f.description().equals(row.get("description"))
            && f.capacity()==integer(row.get("capacity")) && !scheduleChanged && !deadlineChanged);
        if(!changed) return detailFrom(row,principal);
        db.update("""
            UPDATE recruitment SET title=?,description=?,starts_at=?,response_deadline=?,
            capacity=?,version=version+1,updated_at=now() WHERE id=?
            """,f.title(),f.description(),stamp(f.start()),stamp(f.deadline()),f.capacity(),id);
        if(f.capacity()==count && integer(row.get("capacity"))>count)
            notifyFull(id,groupId,principal,f.title());
        if(scheduleChanged || deadlineChanged) {
            var recipients=db.queryForList("""
                SELECT member_id FROM recruitment_response
                WHERE recruitment_id=? AND response='PARTICIPATING'
                """,Long.class,id);
            for(Long recipient:recipients)
                inbox.emit(principal,"RECRUITMENT","모임 일정 변경",
                   "참여 중인 모임의 날짜 또는 마감 시각이 변경됐어요: "+f.title(),
                   id,null,null,recipient,"recruitment-changed:"+id+":"+(lng(row.get("version"))+1));
            for(Long recipient:recipients) push.enqueue(groupId,id,principal,
                "recruitment-changed:"+id+":"+(lng(row.get("version"))+1),"UPDATED",recipient);
        }
        discord.changed(id);
        return get(groupId,id,principal);
    }

    @Transactional
    public void close(long groupId,long id,MemberPrincipal principal) {
        var role=groups.requireCurrentRole(groupId,principal);
        Map<String,Object> row=one(groupId,id,true);
        if(lng(row.get("author_member_id"))!=principal.groupMemberId() && role!=GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","모임 작성자나 파티장만 마감할 수 있습니다.");
        if("OPEN".equals(row.get("status"))) {
            Timestamp boundary=db.queryForObject("select clock_timestamp()",Timestamp.class);
            settlement.captureDueAt(groupId,boundary);
            settlement.captureManualClose(groupId,id);
            db.update("""
                UPDATE recruitment SET status='CLOSED',version=version+1,updated_at=?,
                  cancelled=(recruitment_type='INSTANT' AND response_deadline>?)
                WHERE id=?
                """,boundary,boundary,id);
            emitClosed(id,groupId,(String)row.get("title"),true);
        }
    }

    @Transactional
    public Detail confirm(long groupId,long id,MemberPrincipal principal) {
        var role=groups.requireCurrentRole(groupId,principal);
        var row=one(groupId,id,true);
        if(lng(row.get("author_member_id"))!=principal.groupMemberId() && role!=GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","모임 작성자나 파티장만 모임을 확정할 수 있습니다.");
        if(Boolean.TRUE.equals(row.get("manually_confirmed"))) return detailFrom(row,principal);
        var boundary=db.queryForObject("select clock_timestamp()",Timestamp.class);
        if(!"OPEN".equals(row.get("status")) || !instant(row.get("response_deadline")).isAfter(boundary.toInstant()))
            throw conflict("RECRUITMENT_CLOSED","모집 중인 모임만 확정할 수 있습니다.");
        settlement.captureConfirmed(groupId,id,boundary);
        db.update("""
            UPDATE recruitment SET status='CLOSED',manually_confirmed=TRUE,version=version+1,updated_at=?
            WHERE id=?
            """,boundary,id);
        emitClosed(id,groupId,(String)row.get("title"),true);
        return detailFrom(one(groupId,id,false),principal);
    }

    @Transactional
    public void delete(long groupId,long id,MemberPrincipal principal) {
        var role=groups.requireCurrentRole(groupId,principal);
        Map<String,Object> row=one(groupId,id,true);
        if(lng(row.get("author_member_id"))!=principal.groupMemberId() && role!=GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","모임 작성자나 파티장만 삭제할 수 있습니다.");
        if("INSTANT".equals(row.get("recruitment_type")))throw bad("즉석 모집은 모집 중단으로 종료할 수 있습니다.");
        settlement.captureDue(groupId);
        discord.deleted(id);
        db.update("DELETE FROM recruitment WHERE id=? AND group_id=?",id,groupId);
        db.update("DELETE FROM in_app_notification WHERE group_id=? AND type='RECRUITMENT' AND target_id=?",groupId,id);
    }

    /** A recruitment's first full transition is an immutable business event. */
    private void notifyFull(long id,long groupId,MemberPrincipal actor,String title) {
        int first=db.update("""
            UPDATE recruitment SET full_notified_at=now()
            WHERE id=? AND full_notified_at IS NULL
            """,id);
        if(first!=1) return;
        var recipients=db.queryForList("""
            SELECT DISTINCT member_id FROM recruitment_response
            WHERE recruitment_id=? AND response='PARTICIPATING'
            UNION SELECT author_member_id FROM recruitment WHERE id=?
            """,Long.class,id,id);
        for(Long recipient:recipients) {
            inbox.emit(actor,"RECRUITMENT","모임 모집 정원 충족",
                "모임 모집 정원이 모두 찼어요: "+title,
                id,null,null,recipient,"recruitment-full:"+id);
            push.enqueue(groupId,id,actor,"recruitment-full:"+id,"FULL",recipient);
        }
    }

    private void emitClosed(long id,long groupId,String title,boolean manual) {
        discord.changed(id);
        var closed=db.queryForMap("SELECT recruitment_type,cancelled,manually_confirmed,COALESCE(final_participating_count,0)>=capacity AS full,EXISTS(SELECT 1 FROM recruitment_success WHERE source_id=r.id) AS success FROM recruitment r WHERE r.id=?",id);
        boolean instant="INSTANT".equals(closed.get("recruitment_type"));
        boolean cancelled=Boolean.TRUE.equals(closed.get("cancelled")),success=Boolean.TRUE.equals(closed.get("success"));
        String label=Boolean.TRUE.equals(closed.get("manually_confirmed"))?"모임 확정":instant?(cancelled?"즉석 모집 취소":success?"즉석 모집 성사":"즉석 모집 마감"):"모임 모집 마감";
        // Scheduler has no authenticated actor, so insert through the same
        // recipient/event uniqueness boundary without forging a principal.
        db.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            SELECT m.id,?,'RECRUITMENT',?,?,?,
                   'recruitment-closed:' || ?
            FROM group_member m
            WHERE m.group_id=? AND m.active AND (
                m.id=(SELECT author_member_id FROM recruitment WHERE id=?)
                OR EXISTS(SELECT 1 FROM recruitment_response rr WHERE rr.recruitment_id=?
                         AND rr.member_id=m.id AND rr.response='PARTICIPATING')
            )
            ON CONFLICT(recipient_id,event_key) DO NOTHING
            """,groupId,label,(instant||Boolean.TRUE.equals(closed.get("manually_confirmed"))?label+": ":"모임 모집이 마감됐어요: ")+title,id,id,groupId,id,id);
        if(!manual || success || Boolean.TRUE.equals(closed.get("full")))
            engagement.enqueueInbox(groupId,"recruitment-closed:"+id,instant?"INSTANT_CLOSED":"RECRUITMENT_CLOSED");
    }

    @Scheduled(fixedDelay=30000, initialDelay=30000)
    public void closeExpired() {
        // Database time is the authority; get/list/vote enforce expiry without waiting for this task.
        var ids=db.queryForList("""
            SELECT id FROM recruitment WHERE status='OPEN' AND response_deadline<=now()
            ORDER BY response_deadline,id LIMIT 100
            """,Long.class);
        for(Long id:ids) {
            try { closeExpiredRecruitment(id); }
            catch (RuntimeException error) {
                log.warn("Could not close expired recruitment {} ({}); the next sweep will retry it", id, error.getClass().getSimpleName());
            }
        }
    }

    private void closeExpiredRecruitment(long id) {
        transactions.executeWithoutResult(tx->{
            var groupIds=db.queryForList("SELECT group_id FROM recruitment WHERE id=?",Long.class,id);
            if(groupIds.isEmpty())return;
            long groupId=groupIds.getFirst();
            if(db.queryForList("SELECT id FROM groups WHERE id=? FOR UPDATE",Long.class,groupId).isEmpty())return;
            var due=db.queryForList("""
                SELECT id,group_id,title FROM recruitment
                WHERE id=? AND status='OPEN' AND response_deadline<=clock_timestamp()
                FOR UPDATE
                """,id);
            if(due.isEmpty())return;
            var row=due.getFirst();
            settlement.captureDue(groupId);
            db.update("UPDATE recruitment SET status='CLOSED',version=version+1,updated_at=clock_timestamp() WHERE id=?",id);
            emitClosed(id,lng(row.get("group_id")),(String)row.get("title"),false);
        });
    }
}
