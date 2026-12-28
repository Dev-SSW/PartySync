package github.partysync;

import java.util.*;
import javax.sql.DataSource;
import github.partysync.group.*;
import github.partysync.post.*;
import github.partysync.support.TestDatabaseInitializer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class NotificationIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @MockitoSpyBean PostCommentRepository comments;
    @MockitoSpyBean PostRepository posts;
    List<Long> created=new ArrayList<>();
    Access owner, author, other, foreign;
    long category, postId;
    @BeforeEach void setup() throws Exception {
        var group=groups.create(new GroupRequests.Create("Board 3A",null,"Owner"));
        owner=access(group); created.add(owner.groupId);
        var joined=groups.join(new GroupRequests.Join(group.inviteCode(),"Author"));
        author=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        joined=groups.join(new GroupRequests.Join(group.inviteCode(),"Other"));
        other=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        var outside=groups.create(new GroupRequests.Create("Other group",null,"Foreign"));
        foreign=access(outside); created.add(foreign.groupId);
        category=node(mvc.perform(body(auth(post(base(owner)+"/categories"),owner),Map.of("name","Guide"))).andExpect(status().isCreated()).andReturn()).get("categoryId").asLong();
        postId=createPost(author,category,"Original","Plain **literal** <script>alert(1)</script>","PLAIN");
    }
    @AfterEach void cleanup() { for(long id:created) new PartyDeletionRepository(jdbc).deleteContents(id);
    }

    @MockitoSpyBean github.partysync.notification.InAppNotifications inbox;
    @Autowired org.springframework.transaction.support.TransactionTemplate tx;
    private String inboxPath="/api/members/me/notifications";
    long count(Access a) { return jdbc.queryForObject("select count(*) from in_app_notification where recipient_id=?",Long.class,a.memberId); }
    github.partysync.groupmember.auth.MemberPrincipal principal(Access a) {return new github.partysync.groupmember.auth.MemberPrincipal(a.memberId,a.groupId,"Actor",github.partysync.groupmember.GroupRole.MEMBER);}
    void hours(Access a,int hour)throws Exception {mvc.perform(body(auth(patch("/api/members/me/availability-overrides/2026-12-10/available-hours"),a),Map.of("hours",List.of(hour)))).andExpect(status().isOk());}
    void pin(boolean value)throws Exception {mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",value))).andExpect(status().isOk());}
    @Test void unreadInboxPaginationCountsOnlyUnreadAcrossAllPages() throws Exception {
        for (int i=1;i<=3;i++)
            jdbc.update("""
                insert into in_app_notification(recipient_id,group_id,type,title,body,event_key)
                values (?,?,'NOTICE',?,?,?)
                """,owner.memberId,owner.groupId,"테스트 알림 "+i,"알림 본문","unread-filter:"+i);
        var readId=jdbc.queryForObject("""
            select id from in_app_notification where recipient_id=? and event_key='unread-filter:2'
            """, Long.class, owner.memberId);
        mvc.perform(auth(patch(inboxPath+"/"+readId+"/read"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath).param("unreadOnly","true").param("page","0").param("size","1"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(2))
            .andExpect(jsonPath("$.content.length()").value(1))
            .andExpect(jsonPath("$.content[0].readAt").isEmpty())
            .andExpect(jsonPath("$.hasNext").value(true));
        mvc.perform(auth(get(inboxPath).param("unreadOnly","true").param("page","1").param("size","1"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(2))
            .andExpect(jsonPath("$.content.length()").value(1))
            .andExpect(jsonPath("$.hasNext").value(false));
        mvc.perform(auth(get(inboxPath).param("page","0").param("size","10"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(3));
        mvc.perform(auth(get(inboxPath).param("unreadOnly","true"),foreign))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(0));
    }
    @Test void scheduleWithoutPushAndRetry()throws Exception {
        hours(author,9); hours(author,9);
        assertThat(count(author)).isZero(); assertThat(count(owner)).isEqualTo(1); assertThat(count(other)).isEqualTo(1); assertThat(count(foreign)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from push_delivery",Long.class)).isZero();
    }
    @Test void weeklyPutAndOverrideDeleteRetries()throws Exception {
        String weekly="/api/members/me/weekly-availability", date="/api/members/me/availability-overrides/2026-12-10";
        var body=Map.of("slots",List.of(Map.of("dayOfWeek","THURSDAY","startMinute",600,"endMinute",660)));
        for(int i=0;i<2;i++)mvc.perform(body(auth(put(weekly),author),body)).andExpect(status().isOk());
        assertThat(count(owner)).isEqualTo(1);
        for(int i=0;i<2;i++)mvc.perform(body(auth(put(date),author),Map.of("slots",List.of()))).andExpect(status().isOk());
        assertThat(count(owner)).isEqualTo(1);
        for(int i=0;i<2;i++)mvc.perform(auth(delete(date),author)).andExpect(status().isNoContent());
        assertThat(count(owner)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select event_count from in_app_notification where recipient_id=? and type='SCHEDULE'",Integer.class,owner.memberId)).isEqualTo(3);
        assertThat(jdbc.queryForObject("""
            select event_key like 'schedule:2m:%' from in_app_notification
            where recipient_id=? and type='SCHEDULE'
            """,Boolean.class,owner.memberId)).isTrue();
        assertThat(jdbc.queryForObject("""
            select body like '최근 2분간 일정이%' from in_app_notification
            where recipient_id=? and type='SCHEDULE'
            """,Boolean.class,owner.memberId)).isTrue();
    }
    @Test void scheduleChangesFromMultipleMembersMergeAndReadIsReopened()throws Exception {
        hours(author,9); hours(other,10);
        assertThat(count(owner)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select event_count from in_app_notification where recipient_id=?",Integer.class,owner.memberId)).isEqualTo(2);
        mvc.perform(auth(patch(inboxPath+"/read-all"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath+"/unread-count"),owner)).andExpect(jsonPath("$.count").value(0));
        hours(author,11);
        mvc.perform(auth(get(inboxPath),owner))
          .andExpect(jsonPath("$.content[0].eventCount").value(3))
          .andExpect(jsonPath("$.content[0].readAt").isEmpty())
          .andExpect(jsonPath("$.content[0].latestEventAt").isNotEmpty());
        assertThat(count(owner)).isEqualTo(1);
        long id = jdbc.queryForObject("select id from in_app_notification where recipient_id=?", Long.class, owner.memberId);
        mvc.perform(auth(patch(inboxPath+"/"+id+"/read").param("eventCount","2"),owner))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("NOTIFICATION_CHANGED"));
        mvc.perform(auth(get(inboxPath+"/unread-count"),owner)).andExpect(jsonPath("$.count").value(1));
        mvc.perform(auth(patch(inboxPath+"/"+id+"/read").param("eventCount","3"),owner)).andExpect(status().isNoContent());
    }

    @Test void commentOnlyNotifiesActivePostAuthor()throws Exception {
        comment(author,"Self"); assertThat(count(author)).isZero();
        long id=comment(other,"Other");assertThat(count(author)).isEqualTo(1);assertThat(count(other)).isZero();assertThat(count(owner)).isZero();
        mvc.perform(auth(delete(commentPath()+"/"+id),other)).andExpect(status().isNoContent());
        mvc.perform(auth(get(commentPath()),other)).andExpect(status().isOk());assertThat(count(author)).isEqualTo(1);
    }

    @Test void deletedCommentAndReplyTargetsDisappearFromTheInboxAndReadEndpoints() throws Exception {
        long parent = comment(other, "Original comment");
        long unaffected = comment(owner, "Keep this comment");
        long reply = node(mvc.perform(body(auth(post(commentPath()), owner),
            Map.of("content", "A reply", "parentCommentId", parent))).andExpect(status().isCreated()).andReturn()).get("commentId").asLong();
        pin(true);

        long commentNotice = jdbc.queryForObject("select id from in_app_notification where recipient_id=? and comment_id=?",
            Long.class, author.memberId, parent);
        long replyNotice = jdbc.queryForObject("select id from in_app_notification where recipient_id=? and comment_id=?",
            Long.class, other.memberId, reply);
        mvc.perform(auth(delete(commentPath() + "/" + parent), other)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath), author)).andExpect(jsonPath("$.totalElements").value(2))
            .andExpect(jsonPath("$.content[?(@.commentId == " + unaffected + ")]").isNotEmpty());
        mvc.perform(auth(get(inboxPath + "/unread-count"), author)).andExpect(jsonPath("$.count").value(2));
        mvc.perform(auth(patch(inboxPath + "/" + commentNotice + "/read"), author)).andExpect(status().isNotFound());
        mvc.perform(auth(patch(inboxPath + "/" + replyNotice + "/read"), other)).andExpect(status().isNoContent());

        mvc.perform(auth(delete(commentPath() + "/" + reply), owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath), other)).andExpect(jsonPath("$.totalElements").value(1));
        mvc.perform(auth(patch(inboxPath + "/" + replyNotice + "/read"), other)).andExpect(status().isNotFound());
    }
    @Test void deletedPostNotificationsAreRemovedAndHistoricalOrphansAreHidden() throws Exception {
        comment(other,"New comment");
        pin(true);
        mvc.perform(auth(delete(postPath()),owner)).andExpect(status().isNoContent());
        assertThat(count(author)).isZero();
        jdbc.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            VALUES (?,?,'COMMENT','Old comment','Deleted post',?,'old-orphan')
            """, author.memberId,author.groupId,postId);
        mvc.perform(auth(get(inboxPath),author)).andExpect(jsonPath("$.totalElements").value(0));
        mvc.perform(auth(get(inboxPath+"/unread-count"),author)).andExpect(jsonPath("$.count").value(0));
    }

    @Test void inactivePostAuthorIsExcluded()throws Exception {
        groups.removeMember(owner.groupId,author.memberId,new github.partysync.groupmember.auth.MemberPrincipal(owner.memberId,owner.groupId,"Owner",github.partysync.groupmember.GroupRole.OWNER));
        comment(other,"Inactive");assertThat(count(author)).isZero();
        mvc.perform(auth(get(inboxPath),author)).andExpect(status().isUnauthorized());
    }
    @Test void noticeOnlyFalseToTrueAndOnlyOtherPartyMembers()throws Exception {
        pin(true);pin(true);pin(false);pin(false);
        assertThat(count(author)).isEqualTo(1);assertThat(count(other)).isEqualTo(1);assertThat(count(owner)).isZero();assertThat(count(foreign)).isZero();
        pin(true);assertThat(count(author)).isEqualTo(2);
    }
    @Test void paginationReadAndReadAllAreIdempotentAndScoped()throws Exception {
        comment(other,"One");pin(true);hours(other,9);
        var first=node(mvc.perform(auth(get(inboxPath+"?size=1"),author)).andExpect(status().isOk()).andExpect(jsonPath("$.hasNext").value(true)).andReturn());
        long id=first.get("content").get(0).get("notificationId").asLong();
        mvc.perform(auth(get(inboxPath+"?page=1&size=1"),author)).andExpect(jsonPath("$.content[0].notificationId").value(org.hamcrest.Matchers.not((int)id)));
        mvc.perform(auth(get(inboxPath+"/unread-count"),author)).andExpect(jsonPath("$.count").value(3));
        mvc.perform(auth(patch(inboxPath+"/"+id+"/read"),foreign)).andExpect(status().isNotFound());
        mvc.perform(auth(patch(inboxPath+"/"+id+"/read"),other)).andExpect(status().isNotFound());
        for(int i=0;i<2;i++)mvc.perform(auth(patch(inboxPath+"/"+id+"/read"),author)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath+"/unread-count"),author)).andExpect(jsonPath("$.count").value(2));
        for(int i=0;i<2;i++)mvc.perform(auth(patch(inboxPath+"/read-all"),author)).andExpect(status().isNoContent());
        mvc.perform(auth(get(inboxPath+"/unread-count"),author)).andExpect(jsonPath("$.count").value(0));
        mvc.perform(auth(get(inboxPath),author)).andExpect(jsonPath("$.totalElements").value(3)).andExpect(jsonPath("$.content[0].readAt").isNotEmpty());
        assertThat(count(other)).isEqualTo(1);
    }
    @Test void invalidAndUnauthenticatedRequests()throws Exception {
        mvc.perform(get(inboxPath)).andExpect(status().isUnauthorized());
        for(String suffix:List.of("?page=-1","?size=0","?size=51","?page=2147483647&size=20"))mvc.perform(auth(get(inboxPath+suffix),author)).andExpect(status().isBadRequest());
    }
    @Test void eventDedupeAndTransactionRollback() {
        tx.executeWithoutResult(s->{for(int i=0;i<2;i++)inbox.emit(principal(other),"COMMENT","Title","Body",postId,null,null,author.memberId,"fixed-event");});assertThat(count(author)).isEqualTo(1);
        tx.executeWithoutResult(s->{inbox.schedule(principal(other),null);s.setRollbackOnly();});assertThat(count(author)).isEqualTo(1);assertThat(count(owner)).isZero();
    }
    @Test void failedCommentAndPinSavesHaveNoNotifications()throws Exception {
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected")).when(comments).saveAndFlush(any(PostComment.class));
        mvc.perform(body(auth(post(commentPath()),other),Map.of("content","Failed"))).andExpect(status().isInternalServerError());
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected")).when(posts).flush();
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",true))).andExpect(status().isInternalServerError());
        assertThat(count(author)).isZero();assertThat(count(other)).isZero();
    }
    @Test void partyDeletionPreservesForeignNotifications()throws Exception {
        hours(other,9);
        groups.join(new GroupRequests.Join(jdbc.queryForObject("select invite_code from groups where id=?",String.class,foreign.groupId),"Foreign recipient"));
        tx.executeWithoutResult(s->inbox.schedule(principal(foreign),null));
        long before=jdbc.queryForObject("select count(*) from in_app_notification where group_id=?",Long.class,foreign.groupId);
        assertThat(before).isEqualTo(1);
        new PartyDeletionRepository(jdbc).deleteContents(owner.groupId);
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where group_id=?",Long.class,owner.groupId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where group_id=?",Long.class,foreign.groupId)).isEqualTo(before);
    }
    @Test void notificationFailureRollsBackScheduleAndNotificationRows()throws Exception {
        tx.executeWithoutResult(s -> doAnswer(invocation->{invocation.callRealMethod();throw new org.springframework.dao.DataIntegrityViolationException("injected after inbox insert");}).when(inbox).schedule(any(),any()));
        mvc.perform(body(auth(patch("/api/members/me/availability-overrides/2026-12-10/available-hours"),other),Map.of("hours",List.of(9)))).andExpect(status().isInternalServerError());
        assertThat(count(author)).isZero();assertThat(count(owner)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from availability_override where group_member_id=?",Long.class,other.memberId)).isZero();
    }
    @Test void accountLinkNewDeviceAndPasswordRevocationPreserveInbox()throws Exception {
        comment(other,"Before linking");
        String loginId="notif_"+UUID.randomUUID().toString().replace("-", "").substring(0,18),password="Disposable-pass-123",next="Disposable-next-456";
        var account=node(mvc.perform(body(post("/api/auth/register").header("X-PartySync-Client","web"),Map.of("loginId",loginId,"password",password,"ageConfirmed",true,"termsAgreed",true))).andExpect(status().isCreated()).andReturn());
        String accountToken=account.get("accountAccessToken").asText();
        mvc.perform(get(inboxPath).header("Authorization","Bearer "+accountToken)).andExpect(status().isForbidden());
        var linked=node(mvc.perform(body(post("/api/account/memberships/claim").header("Authorization","Bearer "+accountToken),Map.of("memberAccessToken",author.token))).andExpect(status().isOk()).andReturn());
        var session=node(mvc.perform(post("/api/account/groups/"+author.groupId+"/session").header("Authorization","Bearer "+accountToken)).andExpect(status().isOk()).andReturn());
        String memberToken=session.get("memberAccessToken").asText();
        assertThat(session.at("/member/memberId").asLong()).isEqualTo(author.memberId);
        mvc.perform(get(inboxPath).header("Authorization","Bearer "+memberToken)).andExpect(jsonPath("$.totalElements").value(1));
        mvc.perform(body(patch("/api/account/password").header("X-PartySync-Client","web").header("Authorization","Bearer "+accountToken),Map.of("currentPassword",password,"newPassword",next))).andExpect(status().isNoContent());
        mvc.perform(get(inboxPath).header("Authorization","Bearer "+memberToken)).andExpect(status().isUnauthorized());
        assertThat(count(author)).isEqualTo(1);
    }
    @Test void databaseRejectsCrossPartyRecipient() {
        assertThatThrownBy(()->jdbc.update("insert into in_app_notification(recipient_id,group_id,type,title,body,event_key) values(?,?,'COMMENT','x','x','bad')",foreign.memberId,owner.groupId)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    long comment(Access access,String content)throws Exception { return node(mvc.perform(body(auth(post(commentPath()),access),Map.of("content",content))).andExpect(status().isCreated()).andReturn()).get("commentId").asLong(); }
    long createPost(Access access,long category,String title,String content,String format)throws Exception { return node(mvc.perform(body(auth(post(base(access)+"/posts"),access),Map.of("categoryId",category,"title",title,"content",content,"contentFormat",format))).andExpect(status().isCreated()).andReturn()).get("postId").asLong(); }
    String postPath(){return base(owner)+"/posts/"+postId;} String commentPath(){return postPath()+"/comments";}
    String base(Access a){return "/api/groups/"+a.groupId;}
    Access access(GroupResponses.Created v){return new Access(v.group().groupId(),v.member().memberId(),v.memberAccessToken());}
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request,Access access){return request.header("Authorization","Bearer "+access.token);}
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request,Object value){return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(value));}
    JsonNode node(MvcResult result){return json.readTree(result.getResponse().getContentAsByteArray());}
    record Access(long groupId,long memberId,String token){@Override public String toString(){return "Access[redacted]";}}
}
