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
 public InAppNotifications(JdbcTemplate jdbc) { this.jdbc=jdbc; }
 public record Item(long notificationId,long groupId,String type,String title,String body,Long targetId,Long commentId,LocalDate targetDate,Instant createdAt,Instant readAt) {}
 public record Page(List<Item> content,int page,int size,long totalElements,boolean hasNext) {}
 @Transactional(propagation=Propagation.MANDATORY)
 public void emit(MemberPrincipal actor,String type,String title,String body,Long target,Long comment,LocalDate date,Long recipient,String event) {
  jdbc.update("""
   insert into in_app_notification(recipient_id,group_id,type,title,body,target_id,comment_id,target_date,event_key)
   select m.id,m.group_id,?,?,?,?,?,?,? from group_member m
   join group_member a on a.id=? and a.group_id=m.group_id and a.active
   where m.group_id=? and m.active and m.id<>? and (?::bigint is null or m.id=?)
   on conflict(recipient_id,event_key) do nothing
   """,type,title,body,target,comment,date,event,actor.groupMemberId(),actor.groupId(),actor.groupMemberId(),recipient,recipient);
 }
 @Transactional(propagation=Propagation.MANDATORY)
 public void schedule(MemberPrincipal actor,LocalDate date) {
  emit(actor,"SCHEDULE","일정 변경",actor.nickname()+"님이 가능한 시간을 변경했어요.",null,null,date,null,"schedule:"+UUID.randomUUID());
 }
 private void active(MemberPrincipal p) {
  if (p==null || !Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from group_member where id=? and group_id=? and active)",Boolean.class,p.groupMemberId(),p.groupId())))
   throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","접근 권한이 없습니다.");
 }
 @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
 public Page list(MemberPrincipal p,int page,int size) {
  active(p);
  if(page<0 || size<1 || size>50 || (long)page*size>Integer.MAX_VALUE) throw new ApiException(HttpStatus.BAD_REQUEST,"INVALID_REQUEST","조회 범위를 확인하세요.");
  var rows=jdbc.query("select * from in_app_notification where recipient_id=? and group_id=? order by created_at desc,id desc limit ? offset ?",(r,i)->new Item(r.getLong("id"),r.getLong("group_id"),r.getString("type"),r.getString("title"),r.getString("body"),r.getObject("target_id",Long.class),r.getObject("comment_id",Long.class),r.getObject("target_date",LocalDate.class),r.getTimestamp("created_at").toInstant(),r.getTimestamp("read_at")==null?null:r.getTimestamp("read_at").toInstant()),p.groupMemberId(),p.groupId(),size,(long)page*size);
  long total=jdbc.queryForObject("select count(*) from in_app_notification where recipient_id=? and group_id=?",Long.class,p.groupMemberId(),p.groupId());
  return new Page(rows,page,size,total,((long)page+1)*size<total);
 }
 @Transactional(readOnly=true)
 public long unread(MemberPrincipal p) { active(p); return jdbc.queryForObject("select count(*) from in_app_notification where recipient_id=? and group_id=? and read_at is null",Long.class,p.groupMemberId(),p.groupId()); }
 @Transactional
 public void read(MemberPrincipal p,long id) {
  active(p);
  if(jdbc.update("update in_app_notification set read_at=coalesce(read_at,now()) where id=? and recipient_id=? and group_id=?",id,p.groupMemberId(),p.groupId())==0)
   throw new ApiException(HttpStatus.NOT_FOUND,"NOTIFICATION_NOT_FOUND","알림을 찾을 수 없습니다.");
 }
 @Transactional
 public void readAll(MemberPrincipal p) { active(p); jdbc.update("update in_app_notification set read_at=now() where recipient_id=? and group_id=? and read_at is null",p.groupMemberId(),p.groupId()); }
}
