package github.partysync.notification;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Map;
import java.util.List;
import java.util.concurrent.*;
import github.partysync.group.*;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties="app.push.dispatch-enabled=false")
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class PushApiIntegrationTest {
    private static final Clock BEFORE_WEEKLY_WINDOW =
        Clock.fixed(Instant.parse("2026-12-13T23:59:59Z"), ZoneOffset.UTC);
    @Autowired MockMvc mvc;
    @MockitoSpyBean JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @MockitoBean PushGateway gateway;
    @Autowired SchedulePushNotifications notifications;
    @MockitoSpyBean PushDeliveryRules deliveryRules;
    @Autowired EngagementPushNotifications engagement;
    @Autowired github.partysync.recruitment.RecruitmentPushNotifications recruitmentPush;
    @Autowired PushSubscriptions pushSubscriptions;
    @Autowired github.partysync.groupmember.auth.MemberTokenService tokens;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;
    GroupResponses.Created owner;
    GroupResponses.Joined member;
    private static final String ENDPOINT="https://fcm.googleapis.com/fcm/send/device-member";
    private static final String AUTH=Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[16]);
    private static final String KEY;
    static { byte[] bytes=new byte[65]; bytes[0]=4; KEY=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }

    @BeforeEach void prepare() throws Exception {
        when(gateway.enabled()).thenReturn(true);
        when(gateway.publicKey()).thenReturn(KEY);
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenReturn(201);
        owner=groups.create(new GroupRequests.Create("Raid",null,"Owner"));
        member=groups.join(new GroupRequests.Join(owner.inviteCode(),"Member"));
    }
    @AfterEach void cleanup() {
        // Durable weekly receipts intentionally do not cascade with subscription
        // deletion. Reset the independent ledger between isolated test fixtures.
        jdbc.execute("truncate weekly_push_receipt");
        jdbc.execute("truncate groups restart identity cascade");
        jdbc.execute("truncate user_account restart identity cascade");
    }

    private long startFixture(boolean confirmed, int finalCount) {
        long group=owner.group().groupId();
        long id=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash,status,manually_confirmed,final_participating_count)
            VALUES (?,?,'Start fixture',now()+interval '40 minutes',now()-interval '1 hour',
                2,?,?,'CLOSED',?,?) RETURNING id
            """,Long.class,group,owner.member().memberId(),java.util.UUID.randomUUID(),"a".repeat(64),
            confirmed,finalCount);
        jdbc.update("INSERT INTO recruitment_response(recruitment_id,group_id,member_id,response) VALUES (?,?,?,'PARTICIPATING')",
            id,group,member.member().memberId());
        return id;
    }

    @Test void startNotificationsRequireAConfirmedOrSuccessfulMeetingAtEnqueueAndDispatch() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long underfilled=startFixture(false,1), merelyClosed=startFixture(false,2),
            confirmed=startFixture(true,1), successful=startFixture(false,2);
        jdbc.update("""
            INSERT INTO recruitment_success(source_id,group_id,recruitment_type,capacity,participating_count,closed_at)
            VALUES (?,?,'PLANNED',2,2,now())
            """,successful,owner.group().groupId());
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        assertThat(jdbc.queryForList("SELECT target_id FROM in_app_notification WHERE event_key LIKE 'start:%' ORDER BY target_id",Long.class))
            .containsExactly(confirmed,successful).doesNotContain(underfilled,merelyClosed);
        assertThat(jdbc.queryForList("SELECT target_id FROM engagement_push_delivery WHERE kind='START' ORDER BY target_id",Long.class))
            .containsExactly(confirmed,successful);
        jdbc.update("UPDATE recruitment SET manually_confirmed=false,cancelled=true WHERE id=?",confirmed);
        engagement.dispatch();
        verify(gateway,times(1)).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void aStartReminderCannotSurviveQuietHoursPastItsValidityWindow() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long id=startFixture(true,1);
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        doReturn(java.time.Instant.now().plusSeconds(3600)).when(deliveryRules)
            .quietUntil(eq(member.member().memberId()),any(java.time.Instant.class));
        engagement.dispatch();
        assertThat(jdbc.queryForObject("SELECT sent_at IS NOT NULL AND delivered_at IS NULL FROM engagement_push_delivery WHERE target_id=?",
            Boolean.class,id)).isTrue();
        doReturn(null).when(deliveryRules).quietUntil(eq(member.member().memberId()),any(java.time.Instant.class));
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void createdBoardPollEnqueuesExactlyOnePromptPushForOtherSubscribedMembers() throws Exception {
        subscribe(member.memberAccessToken(), ENDPOINT);
        String authorEndpoint="https://fcm.googleapis.com/fcm/send/device-owner-poll";
        subscribe(owner.memberAccessToken(), authorEndpoint);
        assertThat(deliveryRules.enabled(member.member().memberId(),"BOARD_POLL_CREATED")).isTrue();
        long postId=createBoardPoll();
        String key="board-poll-created:"+postId;
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='POLL_CREATED' AND event_key=?
            """,Long.class,key)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT due_at <= now() FROM engagement_push_delivery WHERE event_key=?
            """,Boolean.class,key)).isTrue();
        new org.springframework.transaction.support.TransactionTemplate(transactionManager)
            .executeWithoutResult(status->engagement.enqueueBoardPollCreated(
                owner.group().groupId(),postId,
                new github.partysync.groupmember.auth.MemberPrincipal(
                    owner.member().memberId(),owner.group().groupId(),"Owner",
                    github.partysync.groupmember.GroupRole.OWNER)));
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE event_key=?
            """,Long.class,key)).isEqualTo(1);
        jdbc.update("UPDATE engagement_push_delivery SET due_at=now()-interval '1 second' WHERE event_key=?",key);
        engagement.dispatch();
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(1)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        verify(gateway,never()).send(eq(authorEndpoint),anyString(),anyString(),anyString());
        assertThat(json.readTree(payload.getValue()).get("title").asText()).isEqualTo("Raid · 새 게시판 투표");
        assertThat(json.readTree(payload.getValue()).get("body").asText()).contains("Game night push");
        assertThat(json.readTree(payload.getValue()).get("url").asText())
            .isEqualTo("/groups/"+owner.group().groupId()+"/posts/"+postId);
        engagement.dispatch();
        verify(gateway,times(1)).send(eq(ENDPOINT),anyString(),anyString(),anyString());
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE event_key=? AND delivered_at IS NOT NULL
            """,Long.class,key)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification WHERE event_key=? AND recipient_id=? AND type='BOARD_POLL'
            """,Long.class,key,member.member().memberId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM in_app_notification WHERE event_key=? AND recipient_id=?",
            Long.class,key,owner.member().memberId())).isZero();
        assertThat(json.readTree(payload.getValue()).get("event").asText()).isEqualTo("BOARD_POLL_CREATED");
        assertThat(json.readTree(payload.getValue()).get("party").asText()).isEqualTo("Raid");
        assertThat(json.readTree(payload.getValue()).get("group").asText()).isEqualTo(String.valueOf(owner.group().groupId()));
        assertThat(json.readTree(payload.getValue()).get("scope").asText()).matches("(account|guest):[1-9][0-9]*");
    }

    @Test void boardPollCreationPushRespectsCategoryAndEventOptOutAndDeletedPosts() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        String base="/api/members/me/push/";
        mvc.perform(put(base+"preferences/BOARD_POLL")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isNoContent());
        long categoryOff=createBoardPoll();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE event_key=?",
            Long.class,"board-poll-created:"+categoryOff)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM in_app_notification WHERE event_key=? AND recipient_id=?",
            Long.class,"board-poll-created:"+categoryOff,member.member().memberId())).isEqualTo(1);
        mvc.perform(put(base+"preferences/BOARD_POLL")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isNoContent());
        mvc.perform(put(base+"events/BOARD_POLL_CREATED")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isNoContent());
        long eventOff=createBoardPoll();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE event_key=?",
            Long.class,"board-poll-created:"+eventOff)).isZero();
        mvc.perform(put(base+"events/BOARD_POLL_CREATED")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isNoContent());
        long removed=createBoardPoll();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE event_key=?",
            Long.class,"board-poll-created:"+removed)).isEqualTo(1);
        jdbc.update("UPDATE engagement_push_delivery SET due_at=now()-interval '1 second' WHERE event_key=?",
            "board-poll-created:"+removed);
        jdbc.update("DELETE FROM post WHERE id=?",removed);
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    /**
     * A queued notification created during suspension must never be delivered after
     * the account is reinstated, including after a dispatcher restart.
     */
    @Test void suspendedRecipientIsExcludedAtEnqueueAndIsNotReplayedAfterLift() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long memberId=member.member().memberId(),groupId=owner.group().groupId();
        long userId=jdbc.queryForObject("""
            INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
            VALUES('restricted_push_test','test-hash',localtimestamp,localtimestamp) RETURNING id
            """,Long.class);
        jdbc.update("UPDATE group_member SET user_id=?,access_token_hash=NULL WHERE id=?",userId,memberId);
        jdbc.update("""
            INSERT INTO service_account_restriction(user_id,reason,details,ends_at)
            VALUES (?,'SPAM','Repeated unsolicited party messages',now()+interval '7 days')
            """,userId);
        assertThat(deliveryRules.mayDeliver(memberId)).isFalse();

        long firstPostId=createBoardPoll();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE member_id=? AND event_key=?
            """,Long.class,memberId,"board-poll-created:"+firstPostId)).isZero();

        var actor=new github.partysync.groupmember.auth.MemberPrincipal(
            owner.member().memberId(),groupId,"Owner",github.partysync.groupmember.GroupRole.OWNER);
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        tx.executeWithoutResult(status->notifications.changed(actor));
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM push_delivery WHERE subscription_id IN
              (SELECT id FROM push_subscription WHERE group_member_id=?)
            """,Long.class,memberId)).isZero();

        long recruitmentId=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash)
            VALUES (?,?,'Restricted push poll',now()+interval '3 days',
                now()+interval '2 days',5,?,?) RETURNING id
            """,Long.class,groupId,owner.member().memberId(),java.util.UUID.randomUUID(),"a".repeat(64));
        tx.executeWithoutResult(status->recruitmentPush.enqueue(groupId,recruitmentId,actor,
            "restricted-recruitment-test","CREATED",null));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_push_delivery",
            Long.class)).isZero();

        long postId=notificationTestPost();
        long commentId=notificationTestComment(postId,"Restricted party comment");
        String event="restricted-comment-test";
        notificationTestInbox(postId,commentId,event,"Comment while suspended");
        engagement.enqueueInbox(groupId,event,"COMMENT");
        long startId=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash,status,manually_confirmed)
            VALUES (?,?,'Starting while restricted',now()+interval '40 minutes',
                now()-interval '20 minutes',5,?,?,'CLOSED',true) RETURNING id
            """,Long.class,groupId,owner.member().memberId(),java.util.UUID.randomUUID(),"b".repeat(64));
        jdbc.update("""
            INSERT INTO recruitment_response(recruitment_id,group_id,member_id,response)
            VALUES (?,?,?,'PARTICIPATING')
            """,startId,groupId,memberId);
        long unansweredId=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash,created_at)
            VALUES (?,?,'Unanswered while restricted',now()+interval '3 days',
                now()+interval '23 hours 59 minutes',5,?,?,now()-interval '25 hours') RETURNING id
            """,Long.class,groupId,owner.member().memberId(),java.util.UUID.randomUUID(),"c".repeat(64));
        var week=java.time.LocalDate.of(2026,12,14);
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event WHERE user_id=?
            """,Long.class,userId)).isEqualTo(3);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event WHERE user_id=? AND event_key LIKE ?
            """,Long.class,userId,"start:"+startId+":%")).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event WHERE user_id=? AND event_key=?
            """,Long.class,userId,"unanswered:"+unansweredId+":24h")).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event WHERE user_id=? AND event_key=?
            """,Long.class,userId,"weekly:"+week)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE member_id=? AND sent_at IS NULL
            """,Long.class,memberId)).isZero();

        jdbc.update("UPDATE service_account_restriction SET lifted_at=now() WHERE user_id=?",userId);
        assertThat(deliveryRules.mayDeliver(memberId)).isTrue();
        // The scheduler must not replay reminders that became due during suspension.
        engagement.enqueueDue(BEFORE_WEEKLY_WINDOW);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE member_id=? AND sent_at IS NULL
            """,Long.class,memberId)).isZero();
        engagement.dispatch(); notifications.dispatch(); recruitmentPush.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());

        long newPostId=createBoardPoll();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE member_id=? AND event_key=?
            """,Long.class,memberId,"board-poll-created:"+newPostId)).isEqualTo(1);
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-13T23:59:59Z, false", // Monday 08:59:59 Seoul
        "2026-12-14T00:00:00Z, true",
        "2026-12-14T00:59:59Z, true",
        "2026-12-14T01:00:00Z, false",
        "2026-12-15T00:00:00Z, false"
    })
    void weeklyReminderUsesTheMondayNineOClockWindow(String instant, boolean due) throws Exception {
        subscribe(member.memberAccessToken(), ENDPOINT);
        var clock = Clock.fixed(Instant.parse(instant), ZoneOffset.UTC);
        var events = due ? List.of("weekly:2026-12-14") : List.<String>of();
        var inboxEvents = due ? List.of("weekly:2026-12-14:" + owner.group().groupId()) : List.<String>of();

        engagement.enqueueDue(clock);
        engagement.enqueueDue(clock);

        assertThat(jdbc.queryForList("""
            SELECT event_key FROM in_app_notification WHERE recipient_id=? AND event_key LIKE 'weekly:%'
            """, String.class, member.member().memberId())).containsExactlyElementsOf(inboxEvents);
        assertThat(jdbc.queryForList("""
            SELECT event_key FROM engagement_push_delivery WHERE member_id=? AND kind='WEEKLY'
            """, String.class, member.member().memberId())).containsExactlyElementsOf(events);
        engagement.dispatch();
        verify(gateway, times(events.size())).send(eq(ENDPOINT), eq(KEY), eq(AUTH),
            contains("\"WEEKLY_CHECK\""));
    }

    @Test void expiredRestrictionNeverReplaysOldWeeklyReminderButAllowsNextWeek() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long memberId=member.member().memberId();
        long userId=jdbc.queryForObject("""
            INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
            VALUES('expiry_weekly_test','test-hash',localtimestamp,localtimestamp) RETURNING id
            """,Long.class);
        jdbc.update("UPDATE group_member SET user_id=?,access_token_hash=NULL WHERE id=?",userId,memberId);
        jdbc.update("""
            INSERT INTO service_account_restriction(user_id,reason,details,ends_at)
            VALUES (?,'SPAM','Repeated unwanted activity',now()+interval '1 hour')
            """,userId);
        var week=java.time.LocalDate.of(2026,12,14);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event WHERE user_id=? AND event_key=?
            """,Long.class,userId,"weekly:"+week)).isEqualTo(1);
        jdbc.update("UPDATE service_account_restriction SET ends_at=now()-interval '1 minute' WHERE user_id=?",userId);
        assertThat(deliveryRules.mayDeliver(memberId)).isTrue();
        engagement.enqueueWeeklyForWeek(week);
        engagement.dispatch();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE member_id=? AND kind='WEEKLY'
            """,Long.class,memberId)).isZero();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
        engagement.enqueueWeeklyForWeek(week.plusWeeks(1));
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE member_id=? AND kind='WEEKLY' AND event_key=?
            """,Long.class,memberId,"weekly:"+week.plusWeeks(1))).isEqualTo(1);
    }

    @Test void closeNotificationsDefaultOnAndExplicitOptOutRespectUserChoices() throws Exception {
        long memberId=member.member().memberId();
        assertThat(deliveryRules.enabled(memberId,"BOARD_POLL_CLOSED")).isTrue();
        assertThat(deliveryRules.enabled(memberId,"RECRUITMENT_CLOSED")).isTrue();
        assertThat(deliveryRules.enabled(memberId,"INSTANT_RECRUITMENT")).isTrue();
        mvc.perform(put("/api/members/me/push/events/INSTANT_RECRUITMENT")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isNoContent());
        assertThat(deliveryRules.enabled(memberId,"INSTANT_RECRUITMENT")).isFalse();
        assertThat(deliveryRules.enabled(memberId,"RECRUITMENT_START")).isTrue();
        mvc.perform(put("/api/members/me/push/events/BOARD_POLL_CLOSED")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isNoContent());
        assertThat(deliveryRules.enabled(memberId,"BOARD_POLL_CLOSED")).isFalse();
        mvc.perform(put("/api/members/me/push/quiet-hours")
                .header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json")
                .content("{\"enabled\":true,\"start\":\"22:00\",\"end\":\"08:00\"}"))
            .andExpect(status().isNoContent());
        assertThat(deliveryRules.quietUntil(memberId,java.time.Instant.parse("2026-12-09T15:00:00Z")))
            .isEqualTo(java.time.Instant.parse("2026-12-09T23:00:00Z"));
        assertThat(deliveryRules.quietUntil(memberId,java.time.Instant.parse("2026-12-09T10:00:00Z")))
            .isNull();
    }

    @Test void weeklyReminderTreatsExplicitlyEmptyOverridesAsUnregistered() throws Exception {
        String query="SELECT "+EngagementPushNotifications.weeklyWhere()+
            " FROM group_member m WHERE m.id=?";
        long id=member.member().memberId();
        java.time.LocalDate monday=java.time.LocalDate.of(2026,12,7);
        assertThat(jdbc.queryForObject(query,Boolean.class,monday,monday,id)).isTrue();

        String path="/api/members/me/availability-overrides/2026-12-10";
        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content("{\"slots\":[]}"))
            .andExpect(status().isOk());
        assertThat(jdbc.queryForObject(query,Boolean.class,monday,monday,id)).isTrue();

        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json")
                .content("{\"slots\":[{\"startMinute\":600,\"endMinute\":660}]}"))
            .andExpect(status().isOk());
        assertThat(jdbc.queryForObject(query,Boolean.class,monday,monday,id)).isFalse();
        subscribe(member.memberAccessToken(),ENDPOINT);
        engagement.enqueueWeeklyForWeek(monday);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE member_id=? AND kind='WEEKLY'",Long.class,id)).isZero();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void weeklyPushReceiptSurvivesRepresentativeSubscriptionDeletion() throws Exception {
        var second=groups.create(new GroupRequests.Create("Other weekly party",null,"Second"));
        long account=jdbc.queryForObject("""
            INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
            VALUES('weekly_unique','test-hash',localtimestamp,localtimestamp)
            RETURNING id
            """,Long.class);
        long firstMember=owner.member().memberId();
        long secondMember=second.member().memberId();
        jdbc.update("""
            UPDATE group_member SET user_id=?,access_token_hash=NULL WHERE id IN (?,?)
            """,account,firstMember,secondMember);
        String endpointHash=tokens.hash(ENDPOINT);
        for(long memberId:List.of(firstMember,secondMember)) {
            jdbc.update("""
                INSERT INTO push_subscription(group_member_id,endpoint_hash,endpoint,p256dh,auth)
                VALUES(?,?,?,?,?)
                """,memberId,endpointHash,ENDPOINT,KEY,AUTH);
        }
        var week=java.time.LocalDate.of(2026,12,7);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'
            """,Long.class)).isEqualTo(1);
        engagement.dispatch();
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(1)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getValue()).get("url").asText()).isEqualTo("/");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM weekly_push_receipt",Long.class))
            .isEqualTo(1);
        long representative=jdbc.queryForObject("""
            SELECT member_id FROM engagement_push_delivery WHERE kind='WEEKLY'
            """,Long.class);
        long remaining=representative==firstMember?secondMember:firstMember;

        // Use the actual unsubscribe path, rather than deleting the FK row in the test.
        long representativeGroup=jdbc.queryForObject("""
            SELECT group_id FROM group_member WHERE id=?
            """,Long.class,representative);
        pushSubscriptions.unsubscribe(new github.partysync.groupmember.auth.MemberPrincipal(
            representative,representativeGroup,"Member",
            github.partysync.groupmember.GroupRole.MEMBER), ENDPOINT);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'",Long.class))
            .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM weekly_push_receipt",Long.class))
            .isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM push_subscription WHERE group_member_id=?
            """,Long.class,remaining)).isEqualTo(1);

        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'",Long.class))
            .isZero();
        engagement.dispatch();
        verify(gateway,times(1)).send(anyString(),anyString(),anyString(),anyString());

        // Week-specific identity: the same device remains eligible in a new week.
        engagement.enqueueWeeklyForWeek(week.plusWeeks(1));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'",Long.class))
            .isEqualTo(1);
    }

    @Test void weeklyPushUsesAccountDeviceWeekIdentityWhenRepresentativePartyChanges() throws Exception {
        var second=groups.create(new GroupRequests.Create("Other weekly party",null,"Second"));
        long account=jdbc.queryForObject("""
            INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
            VALUES('weekly_change','test-hash',localtimestamp,localtimestamp)
            RETURNING id
            """,Long.class);
        long firstMember=owner.member().memberId();
        long secondMember=second.member().memberId();
        jdbc.update("""
            UPDATE group_member SET user_id=?,access_token_hash=NULL WHERE id IN (?,?)
            """,account,firstMember,secondMember);
        for(long memberId:List.of(firstMember,secondMember)) {
            jdbc.update("""
                INSERT INTO push_subscription(group_member_id,endpoint_hash,endpoint,p256dh,auth)
                VALUES(?,'same-device-key',?,?,?)
                """,memberId,ENDPOINT,KEY,AUTH);
        }
        var week=java.time.LocalDate.of(2026,12,7);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'
            """,Long.class)).isEqualTo(1);
        engagement.dispatch();
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(1)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getValue()).get("url").asText()).isEqualTo("/");
        jdbc.update("""
            INSERT INTO weekly_availability(group_member_id,day_of_week,start_minute,end_minute)
            VALUES(?,'MONDAY',1080,1140)
            """,firstMember);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE kind='WEEKLY'
            """,Long.class)).isEqualTo(1);
        engagement.dispatch();
        verify(gateway,times(1)).send(anyString(),anyString(),anyString(),anyString());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"대표 해제", "대표 구독 삭제", "모두 해제"})
    void weeklyDeliveryRechecksAllPartiesWithoutWaitingForAnotherScan(String change) throws Exception {
        var second = groups.create(new GroupRequests.Create("Other weekly party",null,"Second"));
        long account = jdbc.queryForObject("""
            INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
            VALUES('weekly_fallback','test-hash',now(),now()) RETURNING id
            """, Long.class);
        long firstMember = owner.member().memberId(), secondMember = second.member().memberId();
        jdbc.update("UPDATE group_member SET user_id=?,access_token_hash=NULL WHERE id IN (?,?)", account, firstMember, secondMember);
        for (long id : List.of(firstMember, secondMember)) jdbc.update("""
            INSERT INTO push_subscription(group_member_id,endpoint_hash,endpoint,p256dh,auth) VALUES(?,?,?,?,?)
            """, id,tokens.hash(ENDPOINT),ENDPOINT,KEY,AUTH);
        var week = java.time.LocalDate.of(2026,12,7);
        engagement.enqueueWeeklyForWeek(week);
        assertThat(jdbc.queryForObject("SELECT member_id FROM engagement_push_delivery WHERE kind='WEEKLY'", Long.class)).isEqualTo(firstMember);
        if (change.equals("대표 구독 삭제")) {
            pushSubscriptions.unsubscribe(new github.partysync.groupmember.auth.MemberPrincipal(firstMember,owner.group().groupId(),"Owner",
                github.partysync.groupmember.GroupRole.OWNER),ENDPOINT);
        } else {
            pushSubscriptions.setEventPreference(new github.partysync.groupmember.auth.MemberPrincipal(firstMember,owner.group().groupId(),"Owner",
                github.partysync.groupmember.GroupRole.OWNER), "WEEKLY_CHECK", false);
            if (change.equals("모두 해제")) pushSubscriptions.setEventPreference(new github.partysync.groupmember.auth.MemberPrincipal(secondMember,second.group().groupId(),"Second",
                github.partysync.groupmember.GroupRole.OWNER), "WEEKLY_CHECK", false);
        }

        engagement.dispatch();
        if (change.equals("모두 해제")) {
            verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
            assertThat(count("weekly_push_receipt")).isZero();
        } else {
            var payload = org.mockito.ArgumentCaptor.forClass(String.class);
            verify(gateway).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
            assertThat(json.readTree(payload.getValue()).get("url").asText()).isEqualTo("/groups/"+second.group().groupId());
            assertThat(count("weekly_push_receipt")).isEqualTo(1);
        }
        engagement.enqueueWeeklyForWeek(week);
        engagement.dispatch();
        assertThat(count("weekly_push_receipt")).isEqualTo(change.equals("모두 해제") ? 0 : 1);
    }


    @Test void commentsUseThirtySecondWindowWhileNoticesAndClosuresAreImmediate() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long group=owner.group().groupId(), recipient=member.member().memberId();
        long post=notificationTestPost();
        jdbc.update("UPDATE post SET pinned=true WHERE id=?",post);
        for(int i=1;i<=2;i++) {
            String key="immediate-notice-"+i;
            jdbc.update("""
                INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
                VALUES (?,?,'NOTICE','New notice','Pinned post',?,?)
                """,recipient,group,post,key);
            engagement.enqueueInbox(group,key,"NOTICE");
        }
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='NOTICE' AND due_at<=now() AND sent_at IS NULL
            """,Long.class)).isEqualTo(2);

        long poll=createBoardPoll();
        String pollKey="board-poll-closed:"+poll;
        jdbc.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            VALUES (?,?,'BOARD_POLL','Poll closed','Results ready',?,?)
            """,recipient,group,poll,pollKey);
        engagement.enqueueInbox(group,pollKey,"POLL_CLOSED");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='POLL_CLOSED' AND due_at<=now() AND sent_at IS NULL
            """,Long.class)).isEqualTo(1);

        long recruitmentId=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash,status,final_participating_count)
            VALUES (?,?,'Closed recruitment',now()+interval '3 days',
                now()+interval '2 days',5,?,?,'CLOSED',5) RETURNING id
            """,Long.class,group,owner.member().memberId(),java.util.UUID.randomUUID(),"d".repeat(64));
        String recruitKey="recruitment-closed:"+recruitmentId;
        jdbc.update("""
            INSERT INTO in_app_notification(recipient_id,group_id,type,title,body,target_id,event_key)
            VALUES (?,?,'RECRUITMENT','Recruitment closed','Recruitment ended',?,?)
            """,recipient,group,recruitmentId,recruitKey);
        engagement.enqueueInbox(group,recruitKey,"RECRUITMENT_CLOSED");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='RECRUITMENT_CLOSED' AND due_at<=now() AND sent_at IS NULL
            """,Long.class)).isEqualTo(1);

        long comment=notificationTestComment(post,"Thirty second comment");
        notificationTestInbox(post,comment,"comment-30-second","Comment");
        engagement.enqueueInbox(group,"comment-30-second","COMMENT");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND due_at>now() AND due_at<=now()+interval '32 seconds'
            """,Long.class)).isEqualTo(1);

        engagement.dispatch();
        var titles=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,atLeast(4)).send(eq(ENDPOINT),anyString(),anyString(),titles.capture());
        var actual=new java.util.ArrayList<String>();
        for(String payload:titles.getAllValues())
            actual.add(json.readTree(payload).get("title").asText());
        assertThat(actual).contains("Raid · 고정 공지","Raid · 게시판 투표 마감","Raid · 모임 투표 마감");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='NOTICE' AND delivered_at IS NOT NULL
            """,Long.class)).isEqualTo(2);
    }

    @Test void adjacentThirtySecondCommentWindowsAreSentSeparately() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long post=notificationTestPost();
        long firstComment=notificationTestComment(post,"First window comment");
        notificationTestInbox(post,firstComment,"first-comment-window","First window only");
        engagement.enqueueInbox(owner.group().groupId(),"first-comment-window","COMMENT");
        // Simulate the first window becoming due while the next 30-second
        // window is already queued. This reproduces the old 60-second overlap.
        jdbc.update("""
            UPDATE engagement_push_delivery
            SET event_key='digest:COMMENT:previous-window',
                due_at=now()-interval '1 second'
            WHERE kind='COMMENT'
            """);
        long secondComment=notificationTestComment(post,"Second window comment");
        notificationTestInbox(post,secondComment,"second-comment-window","Second window only");
        engagement.enqueueInbox(owner.group().groupId(),"second-comment-window","COMMENT");
        // A deterministic future due time within the old, erroneous +60s range.
        // Avoid a flaky test when wall-clock time is near a 30-second boundary.
        jdbc.update("""
            UPDATE engagement_push_delivery SET due_at=now()+interval '45 seconds'
            WHERE kind='COMMENT' AND event_key<>'digest:COMMENT:previous-window'
            """);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery WHERE kind='COMMENT'
            """,Long.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND sent_at IS NULL AND due_at>now()
            """,Long.class)).isEqualTo(1);

        engagement.dispatch();
        var payloads=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(1)).send(eq(ENDPOINT),anyString(),anyString(),payloads.capture());
        assertThat(json.readTree(payloads.getValue()).get("body").asText())
            .isEqualTo("First window only");
        String firstTag=json.readTree(payloads.getValue()).get("tag").asText();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND delivered_at IS NOT NULL
            """,Long.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND sent_at IS NULL
            """,Long.class)).isEqualTo(1);

        jdbc.update("""
            UPDATE engagement_push_delivery
            SET due_at=now()-interval '1 second'
            WHERE kind='COMMENT' AND sent_at IS NULL
            """);
        engagement.dispatch();
        verify(gateway,times(2)).send(eq(ENDPOINT),anyString(),anyString(),payloads.capture());
        assertThat(json.readTree(payloads.getAllValues().getLast()).get("body").asText())
            .isEqualTo("Second window only");
        assertThat(json.readTree(payloads.getAllValues().getLast()).get("tag").asText())
            .isNotEqualTo(firstTag);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND delivered_at IS NOT NULL
            """,Long.class)).isEqualTo(2);
    }

    @Test void digestNeverFallsBackToOldUnreadOrDeletedComments() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long post=notificationTestPost();
        long oldComment=notificationTestComment(post,"Old comment");
        notificationTestInbox(post,oldComment,"old-comment-key","Old unread comment");

        long currentComment=notificationTestComment(post,"Read before push");
        long newId=notificationTestInbox(post,currentComment,"new-comment-key","Read before push");
        engagement.enqueueInbox(owner.group().groupId(),"new-comment-key","COMMENT");

        long deletedComment=notificationTestComment(post,"Deleted before push");
        notificationTestInbox(post,deletedComment,"deleted-comment-key","Deleted before push");
        engagement.enqueueInbox(owner.group().groupId(),"deleted-comment-key","COMMENT");

        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_inbox_item
            """,Long.class)).isEqualTo(2);
        // Both notifications may straddle a real 30-second wall-clock boundary.
        // This test checks stale/deleted item filtering, not same-window batching.
        long queued=jdbc.queryForObject("SELECT count(*) FROM engagement_push_delivery WHERE kind='COMMENT'",Long.class);
        assertThat(queued).isBetween(1L,2L);
        jdbc.update("UPDATE in_app_notification SET read_at=now() WHERE id=?",newId);
        jdbc.update("DELETE FROM post_comment WHERE id=?",deletedComment);
        jdbc.update("UPDATE engagement_push_delivery SET due_at=now()-interval '1 second' WHERE kind='COMMENT'");
        engagement.dispatch();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND sent_at IS NOT NULL
            """,Long.class)).isEqualTo(queued);
    }

    @Test void digestCountsOnlyCurrentlyValidLinkedInboxItems() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        long post=notificationTestPost();
        long readComment=notificationTestComment(post,"Read");
        long readId=notificationTestInbox(post,readComment,"read-comment-key","Should not appear");
        engagement.enqueueInbox(owner.group().groupId(),"read-comment-key","COMMENT");

        long validComment=notificationTestComment(post,"Still unread");
        notificationTestInbox(post,validComment,"valid-comment-key","Only valid comment");
        engagement.enqueueInbox(owner.group().groupId(),"valid-comment-key","COMMENT");

        jdbc.update("UPDATE in_app_notification SET read_at=now() WHERE id=?",readId);
        jdbc.update("UPDATE engagement_push_delivery SET due_at=now()-interval '1 second' WHERE kind='COMMENT'");
        engagement.dispatch();
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(1)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getValue()).get("body").asText())
            .isEqualTo("Only valid comment");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM engagement_push_delivery
            WHERE kind='COMMENT' AND delivered_at IS NOT NULL
            """,Long.class)).isEqualTo(1);
    }

    @Test void subscriptionsAreAuthenticatedIdempotentAndScopedToTheCaller() throws Exception {
        mvc.perform(get("/api/members/me/push/configuration")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/members/me/push/configuration").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken())))
                .andExpect(status().isOk()).andExpect(jsonPath("enabled").value(true)).andExpect(jsonPath("privateKey").doesNotExist());
        subscribe(member.memberAccessToken(),ENDPOINT); subscribe(member.memberAccessToken(),ENDPOINT);
        assertThat(count("push_subscription")).isEqualTo(1);
        mvc.perform(delete("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(Map.of("endpoint",ENDPOINT)))).andExpect(status().isNoContent());
        assertThat(count("push_subscription")).isEqualTo(1);
        for (String endpoint:List.of("http://localhost/private","https://127.0.0.1/path","https://fcm.googleapis.com.evil.example/push","https://fcm.googleapis.com:8443/path","https://user@fcm.googleapis.com/path","https://example.com/path")) {
            mvc.perform(put("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                    .contentType("application/json").content(json.writeValueAsString(Map.of("endpoint",endpoint,"keys",Map.of("p256dh",KEY,"auth",AUTH)))))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(put("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(Map.of("endpoint",ENDPOINT,"keys",Map.of("p256dh","bad","auth",AUTH)))))
                .andExpect(status().isBadRequest());
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void changesNotifyOnlyOtherPartyMembers_andAutosavesAreCoalescedAndNoOpsIgnored() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        subscribe(owner.memberAccessToken(),"https://fcm.googleapis.com/fcm/send/owner");
        var outsider=groups.create(new GroupRequests.Create("Other",null,"Outsider"));
        subscribe(outsider.memberAccessToken(),"https://fcm.googleapis.com/fcm/send/other");
        saveWeekly(60);
        assertThat(count("push_delivery")).isEqualTo(1);
        jdbc.update("update push_delivery set attempts=2");
        saveWeekly(60);
        assertThat(jdbc.queryForObject("select attempts from push_delivery",Integer.class)).isEqualTo(2);
        saveWeekly(120); saveWeekly(180);
        assertThat(count("push_delivery")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select attempts from push_delivery",Integer.class)).isZero();
        notifications.dispatch(); verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
        due(); notifications.dispatch();
        var payload=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getValue()).get("url").asText()).isEqualTo("/groups/"+owner.group().groupId());
        assertThat(json.readTree(payload.getValue()).get("body").asText()).contains("Owner");
        assertThat(count("push_delivery")).isZero();
        String firstTag=json.readTree(payload.getValue()).get("tag").asText();
        saveWeekly(240); due(); notifications.dispatch();
        verify(gateway,times(2)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getAllValues().getLast()).get("tag").asText()).isNotEqualTo(firstTag);
    }

    @Test void overrideChangeAndDeletionNotifyButRepeatedIdenticalOrMissingDeletionDoNot() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        String url="/api/members/me/availability-overrides/2026-11-20";
        for (int attempt=0; attempt<2; attempt++) {
            mvc.perform(put(url).header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken())).contentType("application/json").content("{\"slots\":[]}"))
                    .andExpect(status().isOk());
            if (attempt==0) { assertThat(count("push_delivery")).isEqualTo(1); jdbc.update("delete from push_delivery"); }
            else assertThat(count("push_delivery")).isZero();
        }
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken()))).andExpect(status().isNoContent());
        assertThat(count("push_delivery")).isEqualTo(1);
        jdbc.update("delete from push_delivery");
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken()))).andExpect(status().isNoContent());
        assertThat(count("push_delivery")).isZero();
    }

    @Test void failedScheduleTransactionRollsBackBothScheduleAndNotifications() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        new org.springframework.transaction.support.TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            try { saveWeekly(60); } catch (Exception error) { throw new IllegalStateException(error); }
            assertThat(count("weekly_availability")).isEqualTo(1);
            assertThat(count("push_delivery")).isEqualTo(1);
            status.setRollbackOnly();
        });
        assertThat(count("weekly_availability")).isZero();
        assertThat(count("push_delivery")).isZero();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void unsubscribeAndKickRemoveSubscriptionsAndPendingDeliveries() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT); saveWeekly(60);
        mvc.perform(delete("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(Map.of("endpoint",ENDPOINT)))).andExpect(status().isNoContent());
        assertThat(count("push_delivery")).isZero(); assertThat(count("push_subscription")).isZero();
        subscribe(member.memberAccessToken(),ENDPOINT); saveWeekly(120);
        mvc.perform(delete("/api/groups/"+owner.group().groupId()+"/members/"+member.member().memberId())
                .header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken()))).andExpect(status().isNoContent());
        assertThat(count("push_subscription")).isZero(); assertThat(count("push_delivery")).isZero();
    }

    @Test void goneEndpointsAreRemovedAndTransientFailuresHaveBoundedRetries() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT); saveWeekly(60);
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenReturn(503);
        for (int attempt=1;attempt<=3;attempt++) {
            due(); notifications.dispatch();
            assertThat(count("push_delivery")).isEqualTo(attempt<3 ? 1 : 0);
        }
        var payloads=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(3)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payloads.capture());
        String tag=json.readTree(payloads.getValue()).get("tag").asText();
        for(String payload:payloads.getAllValues())
            assertThat(json.readTree(payload).get("tag").asText()).isEqualTo(tag);
        saveWeekly(120); due();
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenReturn(410);
        notifications.dispatch();
        assertThat(count("push_subscription")).isZero(); assertThat(count("push_delivery")).isZero();
    }

    @Test void recoveryAfterProviderAcceptanceUsesTheSameDisplayTag() throws Exception {
        subscribe(member.memberAccessToken(), ENDPOINT);
        saveWeekly(60);
        due();
        doThrow(new IllegalStateException("synthetic completion failure")).doCallRealMethod().when(jdbc)
            .update(contains("delete from push_delivery where id=? and due_at=? and event_version=?"),
                anyLong(), any(java.sql.Timestamp.class), anyLong());
        notifications.dispatch();
        assertThat(count("push_delivery")).isEqualTo(1);
        due();
        notifications.dispatch();
        assertThat(count("push_delivery")).isZero();
        var payload = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(2)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payload.capture());
        assertThat(json.readTree(payload.getAllValues().get(0)).get("tag"))
            .isEqualTo(json.readTree(payload.getAllValues().get(1)).get("tag"));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
    void refreshingAnInFlightSubscriptionMakesTheOldGoneResponseHarmless(boolean schedule) throws Exception {
        subscribe(member.memberAccessToken(), ENDPOINT);
        long subscription = jdbc.queryForObject("select id from push_subscription", Long.class);
        if (schedule) {
            saveWeekly(60);
            due();
        } else {
            createBoardPoll();
            jdbc.update("update engagement_push_delivery set due_at=now()-interval '1 second'");
        }
        when(gateway.send(eq(ENDPOINT), eq(KEY), eq(AUTH), anyString())).thenAnswer(request -> {
            subscribe(member.memberAccessToken(), ENDPOINT);
            return 410;
        });
        if (schedule) notifications.dispatch();
        else engagement.dispatch();
        assertThat(jdbc.queryForObject("select revision from push_subscription where id=?", Long.class, subscription)).isEqualTo(1L);
        when(gateway.send(eq(ENDPOINT), eq(KEY), eq(AUTH), anyString())).thenReturn(201);
        if (schedule) {
            due();
            notifications.dispatch();
            assertThat(count("push_delivery")).isZero();
        } else {
            jdbc.update("update engagement_push_delivery set due_at=now()-interval '1 second'");
            engagement.dispatch();
            assertThat(jdbc.queryForObject("select count(*) from engagement_push_delivery where delivered_at is not null", Long.class)).isEqualTo(1L);
        }
        verify(gateway, times(2)).send(eq(ENDPOINT), eq(KEY), eq(AUTH), anyString());
    }

    @Test void newChangeDuringDeliveryIsNotLost() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT); saveWeekly(60); due();
        long rowId=jdbc.queryForObject("select id from push_delivery",Long.class);
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenAnswer(invocation -> {
            var lease=jdbc.queryForObject("select due_at from push_delivery",java.sql.Timestamp.class);
            saveWeekly(120);
            // Even a coinciding lease timestamp must not let the old completion
            // delete the new generation of the reused queue row.
            jdbc.update("update push_delivery set due_at=?",lease);
            return 201;
        });
        notifications.dispatch();
        assertThat(count("push_delivery")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select id from push_delivery",Long.class)).isEqualTo(rowId);
        assertThat(jdbc.queryForObject("select event_version from push_delivery",Long.class)).isEqualTo(1L);
        doReturn(201).when(gateway).send(anyString(),anyString(),anyString(),anyString());
        due(); notifications.dispatch();
        assertThat(count("push_delivery")).isZero();
        var payloads=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(2)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payloads.capture());
        String first=json.readTree(payloads.getAllValues().getFirst()).get("tag").asText();
        String second=json.readTree(payloads.getAllValues().getLast()).get("tag").asText();
        assertThat(first).isEqualTo("schedule:"+owner.group().groupId()+":"+rowId);
        assertThat(second).isEqualTo(first+":1");
    }

    @Test void newScheduleGenerationIsNotOverwrittenByOldRetry() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT); saveWeekly(60); due();
        when(gateway.send(anyString(),anyString(),anyString(),anyString())).thenAnswer(invocation -> {
            var lease=jdbc.queryForObject("select due_at from push_delivery",java.sql.Timestamp.class);
            saveWeekly(120);
            jdbc.update("update push_delivery set due_at=?",lease);
            return 503;
        });
        notifications.dispatch();
        assertThat(count("push_delivery")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select attempts from push_delivery",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("select event_version from push_delivery",Long.class)).isEqualTo(1L);
        doReturn(503,201).when(gateway).send(anyString(),anyString(),anyString(),anyString());
        due(); notifications.dispatch();
        due(); notifications.dispatch();
        var payloads=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(gateway,times(3)).send(eq(ENDPOINT),eq(KEY),eq(AUTH),payloads.capture());
        var tags=payloads.getAllValues().stream().map(payload->json.readTree(payload).get("tag").asText()).toList();
        assertThat(tags.get(1)).isNotEqualTo(tags.get(0)).isEqualTo(tags.get(2));
        assertThat(count("push_delivery")).isZero();
    }

    @Test void preferenceUpdateIsAuthenticatedAndStopsQueuedSchedule() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        String route="/api/members/me/push/preferences";
        mvc.perform(get(route).header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken())))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].category").value("SCHEDULE"))
            .andExpect(jsonPath("$[0].enabled").value(true));
        saveWeekly(60);
        assertThat(count("push_delivery")).isEqualTo(1);
        mvc.perform(put(route+"/SCHEDULE").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
            .contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isNoContent());
        assertThat(count("push_delivery")).isZero();
        saveWeekly(120);
        assertThat(count("push_delivery")).isZero();
        mvc.perform(put(route+"/INVALID").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
            .contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isBadRequest());
        mvc.perform(put(route+"/SCHEDULE").header(HttpHeaders.AUTHORIZATION,bearer(member.memberAccessToken()))
            .contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isNoContent());
        saveWeekly(180);
        assertThat(count("push_delivery")).isEqualTo(1);
    }

    @Test void schedulePushIsCoalescedWithinThirtySecondsWithoutTwoMinuteCooldown() throws Exception {
        subscribe(member.memberAccessToken(),ENDPOINT);
        saveWeekly(60);
        assertThat(jdbc.queryForObject("""
            SELECT due_at BETWEEN now()+interval '27 seconds' AND now()+interval '31 seconds'
            FROM push_delivery
            """,Boolean.class)).isTrue();
        saveWeekly(120); saveWeekly(180);
        assertThat(count("push_delivery")).isEqualTo(1);
        assertThat(jdbc.queryForObject("select event_version from push_delivery",Long.class)).isEqualTo(2L);
        assertThat(jdbc.queryForObject("""
            SELECT due_at<=now()+interval '31 seconds' FROM push_delivery
            """,Boolean.class)).isTrue();
        due(); notifications.dispatch();
        verify(gateway,times(1)).send(eq(ENDPOINT),anyString(),anyString(),anyString());
        // A later change is sent within the next 30-second window, with no
        // lingering two-minute cooldown from the previous digest.
        saveWeekly(240);
        assertThat(count("push_delivery")).isEqualTo(1);
        due(); notifications.dispatch();
        verify(gateway,times(2)).send(eq(ENDPOINT),anyString(),anyString(),anyString());
        assertThat(count("push_delivery")).isZero();
    }

    @Test void accountLogoutStopsPendingAndFutureDelivery() throws Exception {
        // 비회원 때 켠 알림도 계정 연결 후 로그아웃하면 중단된다.
        subscribe(member.memberAccessToken(),ENDPOINT);
        var registered=mvc.perform(post("/api/auth/register").header("X-PartySync-Client","web").contentType("application/json")
                .content("{\"loginId\":\"pushuser\",\"password\":\"Safe-password-123!\",\"ageConfirmed\":true,\"termsAgreed\":true}")).andExpect(status().isCreated()).andReturn();
        String account=json.readTree(registered.getResponse().getContentAsByteArray()).get("accountAccessToken").asText();
        var claimed=mvc.perform(post("/api/account/memberships/claim").header(HttpHeaders.AUTHORIZATION,bearer(account)).contentType("application/json")
                .content(json.writeValueAsString(Map.of("memberAccessToken",member.memberAccessToken())))).andExpect(status().isOk()).andReturn();
        String linked=json.readTree(claimed.getResponse().getContentAsByteArray()).get("memberAccessToken").asText();
        assertThat(jdbc.queryForObject("select user_session_id from push_subscription",Long.class)).isNotNull();
        mvc.perform(post("/api/members/me/push/status").header(HttpHeaders.AUTHORIZATION,bearer(linked)).contentType("application/json")
                .content(json.writeValueAsString(Map.of("endpoint",ENDPOINT)))).andExpect(status().isOk()).andExpect(jsonPath("subscribed").value(true));
        saveWeekly(60);
        mvc.perform(post("/api/auth/logout").header("X-PartySync-Client","web").header(HttpHeaders.AUTHORIZATION,bearer(account))).andExpect(status().isNoContent());
        due(); notifications.dispatch(); saveWeekly(120);
        assertThat(count("push_delivery")).isZero();
        verify(gateway,never()).send(anyString(),anyString(),anyString(),anyString());
    }

    @Test void concurrentRegistrationLeavesTheEndpointWithOneAccount() throws Exception {
        var first = claimForPush("pushfirst", owner.memberAccessToken());
        var second = claimForPush("pushsecond", member.memberAccessToken());
        var transactions = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        var firstInserted = new CountDownLatch(1);
        var commitFirst = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var firstRegistration = workers.submit(() -> transactions.executeWithoutResult(status -> {
                pushSubscriptions.subscribe(first.principal(), first.token(), ENDPOINT, KEY, AUTH);
                firstInserted.countDown();
                try {
                    assertThat(commitFirst.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(error);
                }
            }));
            try {
                assertThat(firstInserted.await(10, TimeUnit.SECONDS)).isTrue();
                var secondRegistration = workers.submit(() -> transactions.executeWithoutResult(status -> {
                    jdbc.execute("SET LOCAL application_name='partysync-push-registration-test'");
                    pushSubscriptions.subscribe(second.principal(), second.token(), ENDPOINT, KEY, AUTH);
                }));
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
                boolean waiting = false;
                while (!secondRegistration.isDone() && System.nanoTime() < deadline) {
                    waiting = Boolean.TRUE.equals(jdbc.queryForObject("""
                        select exists(select 1 from pg_stat_activity
                            where application_name='partysync-push-registration-test' and wait_event_type='Lock')
                        """, Boolean.class));
                    if (waiting) break;
                    Thread.sleep(20);
                }
                assertThat(waiting || secondRegistration.isDone()).isTrue();
                commitFirst.countDown();
                secondRegistration.get(10, TimeUnit.SECONDS);
            } finally {
                commitFirst.countDown();
            }
            firstRegistration.get(10, TimeUnit.SECONDS);
        }
        assertThat(jdbc.queryForList("select group_member_id from push_subscription where endpoint_hash=?", Long.class,
            tokens.hash(ENDPOINT))).containsExactly(second.principal().groupMemberId());
    }

    private record PushAccess(github.partysync.groupmember.auth.MemberPrincipal principal, String token) {}

    private PushAccess claimForPush(String loginId, String guestToken) throws Exception {
        var registered = mvc.perform(post("/api/auth/register").header("X-PartySync-Client", "web").contentType("application/json")
            .content(json.writeValueAsString(Map.of("loginId", loginId, "password", "Safe-password-123!", "ageConfirmed", true, "termsAgreed", true))))
            .andExpect(status().isCreated()).andReturn();
        String account = json.readTree(registered.getResponse().getContentAsByteArray()).get("accountAccessToken").asText();
        var claimed = mvc.perform(post("/api/account/memberships/claim").header(HttpHeaders.AUTHORIZATION, bearer(account)).contentType("application/json")
            .content(json.writeValueAsString(Map.of("memberAccessToken", guestToken)))).andExpect(status().isOk()).andReturn();
        var membership = json.readTree(claimed.getResponse().getContentAsByteArray());
        var member = membership.get("member");
        var principal = new github.partysync.groupmember.auth.MemberPrincipal(member.get("memberId").asLong(),
            membership.at("/group/groupId").asLong(), member.get("nickname").asText(),
            github.partysync.groupmember.GroupRole.valueOf(member.get("role").asText()));
        return new PushAccess(principal, membership.get("memberAccessToken").asText());
    }

    private long createBoardPoll() throws Exception {
        long groupId=owner.group().groupId();
        long category=jdbc.queryForObject("""
            SELECT id FROM game_category WHERE group_id=? ORDER BY id LIMIT 1
            """,Long.class,groupId);
        var input=Map.of(
            "categoryId",category,
            "title","Game night push",
            "content","Vote",
            "contentFormat","PLAIN",
            "poll",Map.of(
                "visibility","ANONYMOUS",
                "selectionMode","SINGLE",
                "closesAt",java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC).plusDays(2).withNano(0).toString(),
                "options",List.of("A","B")
            )
        );
        var result=mvc.perform(post("/api/groups/"+groupId+"/posts")
                .header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken()))
                .contentType("application/json").content(json.writeValueAsString(input)))
            .andExpect(status().isCreated()).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).get("postId").asLong();
    }

    private long notificationTestPost() {
        long group=owner.group().groupId();
        long category=jdbc.queryForObject("""
            SELECT id FROM game_category WHERE group_id=? ORDER BY id LIMIT 1
            """,Long.class,group);
        return jdbc.queryForObject("""
            INSERT INTO post(group_id,game_category_id,author_id,title,content,created_at,updated_at)
            VALUES(?,?,?,'Notification test','Body',localtimestamp,localtimestamp) RETURNING id
            """,Long.class,group,category,owner.member().memberId());
    }
    private long notificationTestComment(long post,String content) {
        return jdbc.queryForObject("""
            INSERT INTO post_comment(group_id,post_id,author_id,content,created_at,updated_at)
            VALUES(?,?,?,?,localtimestamp,localtimestamp) RETURNING id
            """,Long.class,owner.group().groupId(),post,owner.member().memberId(),content);
    }
    private long notificationTestInbox(long post,long comment,String event,String body) {
        return jdbc.queryForObject("""
            INSERT INTO in_app_notification(
              recipient_id,group_id,type,title,body,target_id,comment_id,event_key)
            VALUES(?,?,'COMMENT','New comment',?,?,?,?) RETURNING id
            """,Long.class,member.member().memberId(),owner.group().groupId(),body,post,comment,event);
    }

    private void subscribe(String token,String endpoint) throws Exception {
        mvc.perform(put("/api/members/me/push/subscription").header(HttpHeaders.AUTHORIZATION,bearer(token)).contentType("application/json")
                .content(json.writeValueAsString(Map.of("endpoint",endpoint,"keys",Map.of("p256dh",KEY,"auth",AUTH))))).andExpect(status().isNoContent());
    }
    private void saveWeekly(int end) throws Exception {
        mvc.perform(put("/api/members/me/weekly-availability").header(HttpHeaders.AUTHORIZATION,bearer(owner.memberAccessToken())).contentType("application/json").content(weekly(end)))
                .andExpect(status().isOk());
    }
    private String weekly(int end) { return "{\"slots\":[{\"dayOfWeek\":\"MONDAY\",\"startMinute\":0,\"endMinute\":"+end+"}]}"; }
    private long count(String table) { return jdbc.queryForObject("select count(*) from "+table,Long.class); }
    private void due() { jdbc.update("update push_delivery set due_at=now()-interval '1 second'"); }
    private static String bearer(String token) { return "Bearer "+token; }
}
