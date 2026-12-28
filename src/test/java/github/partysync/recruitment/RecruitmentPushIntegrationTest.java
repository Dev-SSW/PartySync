package github.partysync.recruitment;

import github.partysync.group.*;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.notification.*;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

@SpringBootTest(properties="app.push.dispatch-enabled=false")
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class RecruitmentPushIntegrationTest {
    private static final Clock BEFORE_WEEKLY_WINDOW =
        Clock.fixed(Instant.parse("2026-12-13T23:59:59Z"), ZoneOffset.UTC);
    private static final String ENDPOINT="https://fcm.googleapis.com/fcm/send/recipient-recruit";
    private static final String AUTH=Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[16]);
    private static final String KEY;
    static { byte[] bytes=new byte[65]; bytes[0]=4; KEY=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }

    @Autowired JdbcTemplate db;
    @Autowired GroupService groups;
    @Autowired PushSubscriptions subscriptions;
    @Autowired RecruitmentService recruitments;
    @Autowired RecruitmentPushNotifications push;
    @Autowired EngagementPushNotifications engagement;
    @Autowired ObjectMapper json;
    @MockitoBean PushGateway gateway;
    GroupResponses.Created owner;
    GroupResponses.Joined participant;
    MemberPrincipal ownerPrincipal,memberPrincipal;

    @BeforeEach void prepare() throws Exception {
        when(gateway.enabled()).thenReturn(true);
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenReturn(201);
        owner=groups.create(new GroupRequests.Create("Push group",null,"Host"));
        participant=groups.join(new GroupRequests.Join(owner.inviteCode(),"Guest"));
        ownerPrincipal=new MemberPrincipal(owner.member().memberId(),owner.group().groupId(),"Host",GroupRole.OWNER);
        memberPrincipal=new MemberPrincipal(participant.member().memberId(),owner.group().groupId(),"Guest",GroupRole.MEMBER);
    }
    @AfterEach void cleanup() {
        db.execute("truncate groups restart identity cascade");
        db.execute("truncate user_account restart identity cascade");
    }
    private RecruitmentService.Create input(int capacity) {
        var start=OffsetDateTime.now(ZoneOffset.UTC).plusDays(2).withNano(0);
        return new RecruitmentService.Create("Game","Party meetup",start,capacity,start.minusHours(3));
    }
    private long create(String key,int capacity) {
        return recruitments.create(owner.group().groupId(),ownerPrincipal,key,input(capacity)).recruitmentId();
    }
    private void subscribe(MemberPrincipal p,String token,String endpoint) {
        subscriptions.subscribe(p,token,endpoint,KEY,AUTH);
    }
    @Test void creationPushIsDurableDeduplicatedAndUsesSafeDeepLink() throws Exception {
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        String event=UUID.randomUUID().toString();
        // Same payload must be reused when the idempotency key is reused.
        RecruitmentService.Create data=input(2);
        var first=recruitments.create(owner.group().groupId(),ownerPrincipal,event,data);
        recruitments.create(owner.group().groupId(),ownerPrincipal,event,data);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isEqualTo(1);
        assertThat(db.queryForObject("SELECT due_at<=now() FROM recruitment_push_delivery",Boolean.class)).isTrue();
        push.dispatch();
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isZero();
        var captured=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway).send(eq(ENDPOINT),eq(KEY),eq(AUTH),captured.capture());
        assertThat(json.readTree(captured.getValue()).get("url").asText())
            .isEqualTo("/groups/"+owner.group().groupId()+"/recruitments/"+first.recruitmentId());
        assertThat(json.readTree(captured.getValue()).get("title").asText())
            .isEqualTo("Push group · 새 모임 투표");
    }
    @Test void instantPushTtlAndPayloadExpireAtDeadline() throws Exception {
        var time=java.time.ZonedDateTime.now(java.time.ZoneId.of("Asia/Seoul"));
        Assumptions.assumeTrue(time.toLocalDate().equals(time.plusMinutes(16).toLocalDate()));
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        when(gateway.send(anyString(),anyString(),anyString(),anyString(),anyInt())).thenReturn(201);
        var item=recruitments.createInstant(owner.group().groupId(),ownerPrincipal,UUID.randomUUID().toString(),
            new RecruitmentService.InstantCreate("Today","",2,15));
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        var ttl=org.mockito.ArgumentCaptor.forClass(Integer.class);
        push.dispatch();
        verify(gateway).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture(),ttl.capture());
        assertThat(ttl.getValue()).isBetween(1,900);
        var body=json.readTree(payload.getValue());
        assertThat(body.get("event").asText()).isEqualTo("INSTANT_RECRUITMENT");
        assertThat(Long.parseLong(body.get("expiresAt").asText())).isEqualTo(item.responseDeadline().toEpochMilli());
        String ownerEndpoint="https://fcm.googleapis.com/fcm/send/owner-instant";
        subscribe(ownerPrincipal,owner.memberAccessToken(),ownerEndpoint);
        recruitments.vote(owner.group().groupId(),item.recruitmentId(),memberPrincipal,RecruitmentService.Response.PARTICIPATING);
        push.dispatch();
        verify(gateway).send(eq(ownerEndpoint),eq(KEY),eq(AUTH),payload.capture(),ttl.capture());
        assertThat(ttl.getValue()).isBetween(1,900);
        assertThat(json.readTree(payload.getValue()).get("expiresAt").asText()).isEqualTo(Long.toString(item.responseDeadline().toEpochMilli()));
        assertThat(json.readTree(payload.getValue()).get("title").asText()).contains("정원 충족");
    }

    @Test void optOutPreventsNewPushAndFullEventTargetsOnlyInterestedMembers() {
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        subscriptions.setPreference(memberPrincipal,"RECRUITMENT",false);
        long id=create(UUID.randomUUID().toString(),1);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isZero();
        subscriptions.setPreference(memberPrincipal,"RECRUITMENT",true);
        subscribe(ownerPrincipal,owner.memberAccessToken(),"https://fcm.googleapis.com/fcm/send/owner-recruit");
        recruitments.vote(owner.group().groupId(),id,memberPrincipal,RecruitmentService.Response.PARTICIPATING);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isEqualTo(1);
        assertThat(db.queryForObject("select kind from recruitment_push_delivery",String.class)).isEqualTo("FULL");
    }
    @Test void closedRecruitmentCancelsQueuedCreationPush() throws Exception {
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        long id=create(UUID.randomUUID().toString(),2);
        subscribe(ownerPrincipal,owner.memberAccessToken(),"https://fcm.googleapis.com/fcm/send/owner-close");
        recruitments.close(owner.group().groupId(),id,ownerPrincipal);
        assertThat(db.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE kind='RECRUITMENT_CLOSED'",Long.class)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM in_app_notification WHERE event_key=?",Long.class,"recruitment-closed:"+id)).isEqualTo(1);
        db.update("UPDATE recruitment_push_delivery SET due_at=now()-interval '1 second'");
        push.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
        assertThat(db.queryForObject("SELECT count(*) FROM recruitment_push_delivery",Long.class)).isZero();
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void deletedRecruitmentDoesNotSendQueuedClosure() throws Exception {
        subscribe(ownerPrincipal,owner.memberAccessToken(),ENDPOINT);
        long id=create(UUID.randomUUID().toString(),2);
        recruitments.confirm(owner.group().groupId(),id,ownerPrincipal);
        assertThat(db.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE target_id=?",Long.class,id)).isEqualTo(1);
        recruitments.delete(owner.group().groupId(),id,ownerPrincipal);
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void instantConfirmationExpiresFromActualConfirmationTime() throws Exception {
        var time=java.time.ZonedDateTime.now(java.time.ZoneId.of("Asia/Seoul"));
        Assumptions.assumeTrue(time.toLocalDate().equals(time.plusMinutes(16).toLocalDate()));
        subscribe(ownerPrincipal,owner.memberAccessToken(),ENDPOINT);
        var item=recruitments.createInstant(owner.group().groupId(),ownerPrincipal,UUID.randomUUID().toString(),
            new RecruitmentService.InstantCreate("Today","",2,15));
        recruitments.confirm(owner.group().groupId(),item.recruitmentId(),ownerPrincipal);
        assertThat(db.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE target_id=?",Long.class,item.recruitmentId())).isEqualTo(1);
        db.update("UPDATE recruitment SET updated_at=now()-interval '16 minutes' WHERE id=?",item.recruitmentId());
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void unansweredPushIsSentOnceWhenTheDeadlineReachesTwentyFourHours() throws Exception {
        long id=create(UUID.randomUUID().toString(),3);
        db.update("UPDATE recruitment SET response_deadline=now()+interval '25 hours' WHERE id=?",id);
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        assertThat(db.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE target_id=?",Long.class,id)).isZero();

        db.update("UPDATE recruitment SET response_deadline=now()+interval '23 hours 59 minutes', created_at=now()-interval '1 day' WHERE id=?",id);
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        assertThat(db.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE event_key=?",Long.class,"unanswered:"+id+":24h")).isEqualTo(1);
        engagement.dispatch();
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        engagement.dispatch();
        verify(gateway,times(1)).send(eq(ENDPOINT),anyString(),anyString(),anyString());
    }

    @Test void removingSubscriptionOrDeletingPartyClearsPendingPushRows() {
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        create(UUID.randomUUID().toString(),2);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isEqualTo(1);
        subscriptions.unsubscribe(memberPrincipal,ENDPOINT);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isZero();
        subscribe(memberPrincipal,participant.memberAccessToken(),ENDPOINT);
        create(UUID.randomUUID().toString(),2);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isEqualTo(1);
        recruitments.delete(owner.group().groupId(),db.queryForObject(
            "select id from recruitment order by id desc limit 1",Long.class),ownerPrincipal);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isZero();
        create(UUID.randomUUID().toString(),2);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isEqualTo(1);
        groups.removeMember(owner.group().groupId(),participant.member().memberId(),ownerPrincipal);
        assertThat(db.queryForObject("select count(*) from recruitment_push_delivery",Long.class)).isZero();
    }
}
