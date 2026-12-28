package github.partysync.recruitment;

import github.partysync.group.*;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.groupmember.GroupRole;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties="app.push.dispatch-enabled=false")
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class RecruitmentIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate jdbc;
    @Autowired RecruitmentService service;
    @MockitoSpyBean RecruitmentSettlement settlement;
    @Autowired github.partysync.notification.EngagementPushNotifications engagement;
    Access owner, first, second, outsider;
    record Access(long groupId,long memberId,String token) {}
    String base(Access member) { return "/api/groups/"+member.groupId+"/recruitments"; }
    String uri(Access member,long id) { return base(member)+"/"+id; }
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request,Access member) {
        return request.header("Authorization","Bearer "+member.token);
    }
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request,Object value) throws Exception {
        return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(value));
    }
    Map<String,Object> form(String title,int capacity) {
        var start=OffsetDateTime.now(ZoneOffset.UTC).plusDays(3).withNano(0);
        return Map.of("title",title,"description","Party meetup","startsAt",start.toString(),
            "responseDeadline",start.minusHours(2).toString(),"capacity",capacity);
    }
    long create(Access actor,String key,Map<String,Object> input) throws Exception {
        var result=mvc.perform(body(auth(post(base(actor)),actor).header("Idempotency-Key",key),input))
            .andExpect(status().isCreated()).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
    }
    int voteStatus(Access actor,long id,String response) throws Exception {
        return mvc.perform(body(auth(put(uri(actor,id)+"/my-response"),actor),Map.of("response",response)))
            .andReturn().getResponse().getStatus();
    }
    @BeforeEach void setup() {
        var created=groups.create(new GroupRequests.Create("Recruitment",null,"Host"));
        owner=new Access(created.group().groupId(),created.member().memberId(),created.memberAccessToken());
        var a=groups.join(new GroupRequests.Join(created.inviteCode(),"A"));
        first=new Access(owner.groupId,a.member().memberId(),a.memberAccessToken());
        a=groups.join(new GroupRequests.Join(created.inviteCode(),"B"));
        second=new Access(owner.groupId,a.member().memberId(),a.memberAccessToken());
        var other=groups.create(new GroupRequests.Create("Foreign",null,"Foreign"));
        outsider=new Access(other.group().groupId(),other.member().memberId(),other.memberAccessToken());
    }
    @AfterEach void cleanup() {
        jdbc.execute("truncate groups restart identity cascade");
        jdbc.execute("truncate user_account restart identity cascade");
    }

    @Test void originalCreationCanBeRetriedAfterItsDeadline() throws Exception {
        var start=OffsetDateTime.now(ZoneOffset.UTC).plusHours(1).withNano(0);
        var deadline=start.minusHours(2);
        var key=UUID.randomUUID();
        var input=Map.<String,Object>of("title","Existing","description","Party meetup","startsAt",start,
            "responseDeadline",deadline,"capacity",2);
        var fingerprint=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
            String.join("\u0000","Existing","Party meetup",start.toInstant().toString(),
                deadline.toInstant().toString(),"2").getBytes(StandardCharsets.UTF_8)));
        long id=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,description,starts_at,response_deadline,
                                    capacity,idempotency_key,payload_hash)
            VALUES (?,?,?,?,?,?,?,?,?) RETURNING id
            """,Long.class,owner.groupId,owner.memberId,"Existing","Party meetup",start,deadline,2,key,fingerprint);
        assertThat(create(owner,key.toString(),input)).isEqualTo(id);
        var changed=new HashMap<>(input);
        changed.put("capacity",3);
        mvc.perform(body(auth(post(base(owner)),owner).header("Idempotency-Key",key.toString()),changed))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        for (Access actor : List.of(first,outsider)) {
            mvc.perform(body(auth(post(base(actor)),actor).header("Idempotency-Key",key.toString()),input))
                .andExpect(status().isBadRequest());
        }
        assertThat(jdbc.queryForObject("select count(*) from recruitment",Long.class)).isEqualTo(1);
    }

    @Test void deadlineSuccessIsImmutableAndManualClosureAppearsUpcomingWithoutChangingMonthlyTotal() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Deadline",2));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(200);
        jdbc.update("UPDATE recruitment SET response_deadline=now()-interval '1 second' WHERE id=?",id);
        service.closeExpired();
        service.closeExpired();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_success WHERE source_id=?",Long.class,id)).isEqualTo(1);
        mvc.perform(auth(get(base(owner)+"/home"),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.monthlySuccess").value(1)).andExpect(jsonPath("$.upcoming[0].recruitmentId").value(id));
        mvc.perform(auth(delete(uri(owner,id)),owner)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_success WHERE source_id=?",Long.class,id)).isEqualTo(1);
        long early=create(owner,UUID.randomUUID().toString(),form("Early",1));
        assertThat(voteStatus(first,early,"PARTICIPATING")).isEqualTo(200);
        mvc.perform(auth(post(uri(owner,early)+"/close"),owner)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_success",Long.class)).isEqualTo(1);
        mvc.perform(auth(get(base(owner)+"/home"),owner))
            .andExpect(jsonPath("$.upcoming[0].recruitmentId").value(early))
            .andExpect(jsonPath("$.monthlySuccess").value(1));
        mvc.perform(auth(get(base(owner)+"?status=UPCOMING"),owner))
            .andExpect(jsonPath("$.content[0].recruitmentId").value(early));
        mvc.perform(auth(delete("/api/groups/"+owner.groupId+"/members/"+first.memberId),owner))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(base(owner)+"/home"),owner))
            .andExpect(jsonPath("$.upcoming[0].participatingCount").value(1));
    }

    @Test void anExpiredRecruitmentThatFailsDoesNotPreventTheNextOneFromClosing() throws Exception {
        long firstId = create(owner,UUID.randomUUID().toString(),form("Earlier deadline",2));
        long nextId = create(outsider,UUID.randomUUID().toString(),form("Later deadline",2));
        jdbc.update("UPDATE recruitment SET response_deadline=now()-interval '2 minutes' WHERE id=?", firstId);
        jdbc.update("UPDATE recruitment SET response_deadline=now()-interval '1 minute' WHERE id=?", nextId);
        RecruitmentSettlement target = org.springframework.test.util.AopTestUtils.getUltimateTargetObject(settlement);
        doThrow(new IllegalStateException("synthetic settlement failure")).doCallRealMethod().when(target).captureDue(owner.groupId);
        service.closeExpired();
        assertThat(jdbc.queryForObject("select status from recruitment where id=?", String.class, firstId)).isEqualTo("OPEN");
        assertThat(jdbc.queryForObject("select status from recruitment where id=?", String.class, nextId)).isEqualTo("CLOSED");
        service.closeExpired();
        assertThat(jdbc.queryForObject("select status from recruitment where id=?", String.class, firstId)).isEqualTo("CLOSED");
    }

    @Test void underfilledManualCloseFreezesResponsesAfterMemberRemoval() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Underfilled",3));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"UNDECIDED")).isEqualTo(200);
        mvc.perform(auth(post(uri(owner,id)+"/close"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(delete("/api/groups/"+owner.groupId+"/members/"+first.memberId),owner))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(jsonPath("$.participatingCount").value(1))
            .andExpect(jsonPath("$.responseCounts.UNDECIDED").value(1))
            .andExpect(jsonPath("$.participants").isEmpty());
    }

    @Test void manualConfirmationPreservesCountsAndShowsAnUnderfilledPlannedMeeting() throws Exception {
        var input=form("Confirmed meeting",5);
        long id=create(owner,UUID.randomUUID().toString(),input);
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        mvc.perform(auth(post(uri(first,id)+"/confirm"),first)).andExpect(status().isForbidden());
        for(int attempt=0;attempt<2;attempt++) {
            mvc.perform(auth(post(uri(owner,id)+"/confirm"),owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CLOSED"))
                .andExpect(jsonPath("$.closeReason").value("CONFIRMED"))
                .andExpect(jsonPath("$.capacity").value(5))
                .andExpect(jsonPath("$.participatingCount").value(1));
        }
        assertThat(voteStatus(first,id,"DECLINED")).isEqualTo(409);
        mvc.perform(auth(get(base(owner)+"/home"),owner))
            .andExpect(jsonPath("$.upcoming[0].recruitmentId").value(id))
            .andExpect(jsonPath("$.monthlySuccess").value(1));
        var date=OffsetDateTime.parse((String)input.get("startsAt")).atZoneSameInstant(java.time.ZoneId.of("Asia/Seoul")).toLocalDate();
        mvc.perform(auth(get(base(owner)+"/calendar").param("from",date.toString()).param("to",date.toString()),owner))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].meetings[0].recruitmentId").value(id));
    }

    @Test void plannedDeadlineMustBeBetweenTwoHoursAndSevenDaysAndAtLeastTwoHoursBeforeStart() throws Exception {
        var now=OffsetDateTime.now(ZoneOffset.UTC).withNano(0);
        var input=new HashMap<>(form("Deadline validation",2));
        input.put("startsAt",now.plusDays(2).toString());
        input.put("responseDeadline",now.plusDays(2).minusMinutes(119).toString());
        mvc.perform(body(auth(post(base(owner)),owner).header("Idempotency-Key",UUID.randomUUID().toString()),input))
            .andExpect(status().isBadRequest());
        input.put("responseDeadline",now.plusMinutes(119).toString());
        mvc.perform(body(auth(post(base(owner)),owner).header("Idempotency-Key",UUID.randomUUID().toString()),input))
            .andExpect(status().isBadRequest());
        input.put("responseDeadline",now.plusMinutes(121).toString());
        create(owner,UUID.randomUUID().toString(),input);
        input.put("startsAt",now.plusDays(32).toString());
        input.put("responseDeadline",now.plusDays(8).toString());
        mvc.perform(body(auth(post(base(owner)),owner).header("Idempotency-Key",UUID.randomUUID().toString()),input))
            .andExpect(status().isBadRequest());
        input.put("responseDeadline",now.plusDays(7).toString());
        create(owner,UUID.randomUUID().toString(),input);
    }

    @Test void finalCountsSurviveMemberRemovalBeforeAndAfterSchedulerWithoutPersonalData() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Deadline",2));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(owner,id,"DECLINED")).isEqualTo(200);
        jdbc.update("UPDATE recruitment SET response_deadline=now()-interval '1 second' WHERE id=?",id);
        // Membership cleanup runs before the scheduler and must freeze the deadline result.
        mvc.perform(auth(delete("/api/groups/"+owner.groupId+"/members/"+first.memberId),owner))
            .andExpect(status().isNoContent());
        service.closeExpired();
        mvc.perform(auth(delete("/api/groups/"+owner.groupId+"/members/"+second.memberId),owner))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.participatingCount").value(2))
            .andExpect(jsonPath("$.availableSeats").value(0))
            .andExpect(jsonPath("$.responseCounts.PARTICIPATING").value(2))
            .andExpect(jsonPath("$.responseCounts.DECLINED").value(1))
            .andExpect(jsonPath("$.participants.length()").value(0))
            .andExpect(jsonPath("$.responseMembers.PARTICIPATING.length()").value(0));
        mvc.perform(auth(get(base(owner)+"/home"),owner))
            .andExpect(jsonPath("$.upcoming[0].participatingCount").value(2));
        mvc.perform(auth(get(base(owner)+"?status=UPCOMING"),owner))
            .andExpect(jsonPath("$.content[0].participatingCount").value(2));
        assertThat(jdbc.queryForObject("SELECT participating_count FROM recruitment_success WHERE source_id=?",Integer.class,id)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_response WHERE recruitment_id=? AND member_id IN (?,?)",
            Long.class,id,first.memberId,second.memberId)).isZero();
    }

    @Test void unfilledDeadlineAlsoPreservesAnonymousCountsWithoutCountingSuccess() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Unfilled",3));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"UNDECIDED")).isEqualTo(200);
        jdbc.update("UPDATE recruitment SET response_deadline=now()-interval '1 second' WHERE id=?",id);
        service.closeExpired();
        mvc.perform(auth(delete("/api/groups/"+owner.groupId+"/members/"+first.memberId),owner))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(owner,id)),owner))
            .andExpect(jsonPath("$.participatingCount").value(1))
            .andExpect(jsonPath("$.responseCounts.UNDECIDED").value(1))
            .andExpect(jsonPath("$.participants.length()").value(0));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_success WHERE source_id=?",Long.class,id)).isZero();
    }

    @Test void instantRecruitmentCanBeConfirmedInsteadOfCancelled() throws Exception {
        var time=ZonedDateTime.now(ZoneId.of("Asia/Seoul"));
        Assumptions.assumeTrue(time.toLocalDate().equals(time.plusMinutes(16).toLocalDate()));
        var data=Map.of("title","Instant confirmed","description","","capacity",3,"durationMinutes",15);
        var created=mvc.perform(body(auth(post(base(owner)+"/instant"),owner)
            .header("Idempotency-Key",UUID.randomUUID().toString()),data))
            .andExpect(status().isCreated()).andReturn();
        long id=json.readTree(created.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
        mvc.perform(auth(post(uri(owner,id)+"/confirm"),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.closeReason").value("CONFIRMED"))
            .andExpect(jsonPath("$.participatingCount").value(1))
            .andExpect(jsonPath("$.capacity").value(3));
        assertThat(jdbc.queryForObject("SELECT manually_confirmed FROM recruitment_success WHERE source_id=?",Boolean.class,id)).isTrue();
        assertThat(jdbc.queryForObject("SELECT title FROM in_app_notification WHERE event_key=?",String.class,
            "recruitment-closed:"+id)).isEqualTo("모임 확정");
    }

    @Test void instantRecruitmentIsIsolatedAndCancelable() throws Exception {
        var time=ZonedDateTime.now(ZoneId.of("Asia/Seoul"));
        Assumptions.assumeTrue(time.toLocalDate().equals(time.plusMinutes(16).toLocalDate()));
        var data=Map.of("title","Today","description","","capacity",2,"durationMinutes",15);
        String key=UUID.randomUUID().toString();
        var result=mvc.perform(body(auth(post(base(owner)+"/instant"),owner).header("Idempotency-Key",key),data))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.myResponse").value("PARTICIPATING"))
            .andExpect(jsonPath("$.recruitmentType").value("INSTANT")).andReturn();
        long id=json.readTree(result.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
        mvc.perform(body(auth(post(base(owner)+"/instant"),owner).header("Idempotency-Key",key),data))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.recruitmentId").value(id));
        assertThat(voteStatus(owner,id,"DECLINED")).isEqualTo(400);
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(409);
        mvc.perform(auth(get(base(owner)+"?status=OPEN"),owner)).andExpect(jsonPath("$.totalElements").value(0));
        mvc.perform(auth(get(base(owner)+"/home"),owner)).andExpect(jsonPath("$.instant[0].recruitmentId").value(id));
        mvc.perform(auth(post(uri(owner,id)+"/close"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(jsonPath("$.closeReason").value("CANCELLED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_success",Long.class)).isZero();
    }

    @Test void calendarDateFilterUsesSeoulLocalDayAndPartyAuthorization() throws Exception {
        var date=LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(3);
        var firstDay=new HashMap<String,Object>(form("First Seoul day",1));
        firstDay.put("startsAt",date+"T23:30:00+09:00");
        firstDay.put("responseDeadline",date+"T21:30:00+09:00");
        long one=create(owner,UUID.randomUUID().toString(),firstDay);
        var nextDay=new HashMap<String,Object>(form("Next Seoul day",1));
        nextDay.put("startsAt",date.plusDays(1)+"T00:30:00+09:00");
        nextDay.put("responseDeadline",date+"T22:30:00+09:00");
        long two=create(owner,UUID.randomUUID().toString(),nextDay);
        mvc.perform(auth(get(base(owner)+"?date="+date),owner))
            .andExpect(status().isOk()).andExpect(jsonPath("$.content.length()").value(1))
            .andExpect(jsonPath("$.content[0].recruitmentId").value(one));
        mvc.perform(auth(get(base(owner)+"?date="+date.plusDays(1)),owner))
            .andExpect(status().isOk()).andExpect(jsonPath("$.content.length()").value(1))
            .andExpect(jsonPath("$.content[0].recruitmentId").value(two));
        mvc.perform(auth(get(base(owner)+"/calendar?from="+date+"&to="+date.plusDays(1)),owner))
            .andExpect(jsonPath("$.length()").value(0));
        assertThat(voteStatus(first,one,"PARTICIPATING")).isEqualTo(200);
        mvc.perform(auth(get(base(owner)+"/calendar?from="+date+"&to="+date.plusDays(1)),owner))
            .andExpect(jsonPath("$.length()").value(1));
        assertThat(voteStatus(first,two,"PARTICIPATING")).isEqualTo(200);
        mvc.perform(auth(get(base(owner)+"/calendar?from="+date+"&to="+date.plusDays(1)),owner))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].date").value(date.toString()))
            .andExpect(jsonPath("$[0].meetings[0].recruitmentId").value(one))
            .andExpect(jsonPath("$[1].meetings[0].recruitmentId").value(two));
        mvc.perform(auth(get(base(owner)+"/home"),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.ongoing.length()").value(2));
        mvc.perform(auth(get(base(owner)+"/calendar?from="+date+"&to="+date.plusDays(1)),outsider))
            .andExpect(status().isForbidden());
        mvc.perform(auth(get(base(owner)+"?date="+date),outsider))
            .andExpect(status().isForbidden());
    }

    @Test void createIdempotencyAndNoAutomaticParticipation() throws Exception {
        var data=form("Saturday",1);
        String key=UUID.randomUUID().toString();
        long id=create(owner,key,data);
        assertThat(create(owner,key,data)).isEqualTo(id);
        assertThat(jdbc.queryForObject("select count(*) from recruitment",Long.class)).isEqualTo(1);
        mvc.perform(auth(get(uri(owner,id)),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.participatingCount").value(0))
            .andExpect(jsonPath("$.myResponse").isEmpty())
            .andExpect(jsonPath("$.availableSeats").value(1));
        mvc.perform(body(auth(post(base(owner)),owner).header("Idempotency-Key",key),form("Different",1)))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));
        mvc.perform(auth(get(uri(owner,id)),outsider)).andExpect(status().isForbidden());
        mvc.perform(auth(get(base(owner)),outsider)).andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("""
            select count(*) from in_app_notification where type='RECRUITMENT'
            """,Integer.class)).isEqualTo(2);
    }

    @Test void scheduledRemindersOnlyReachCurrentParticipantsOrUnansweredMembers() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Reminder",3));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(second,id,"UNDECIDED")).isEqualTo(200);
        jdbc.update("UPDATE recruitment SET created_at=now()-interval '23 hours' WHERE id=?",id);
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification WHERE event_key LIKE 'unanswered:%'
            """,Integer.class)).isZero();
        jdbc.update("UPDATE recruitment SET created_at=now()-interval '25 hours' WHERE id=?",id);
        engagement.enqueueDue();
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id=? AND event_key=?
            """,Integer.class,owner.memberId,"unanswered:"+id+":1")).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id IN (?,?) AND event_key LIKE 'unanswered:%'
            """,Integer.class,first.memberId,second.memberId)).isZero();
        jdbc.update("UPDATE recruitment SET created_at=now()-interval '73 hours' WHERE id=?",id);
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification WHERE recipient_id=? AND event_key=?
            """,Integer.class,owner.memberId,"unanswered:"+id+":2")).isZero();
        // Simulate the 48-hour interval elapsing after the actual first reminder.
        jdbc.update("""
            UPDATE in_app_notification SET created_at=now()-interval '49 hours'
            WHERE recipient_id=? AND event_key=?
            """,owner.memberId,"unanswered:"+id+":1");
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification WHERE recipient_id=? AND event_key=?
            """,Integer.class,owner.memberId,"unanswered:"+id+":2")).isEqualTo(1);
        mvc.perform(auth(post(uri(owner,id)+"/confirm"),owner)).andExpect(status().isOk());
        jdbc.update("""
            UPDATE recruitment SET starts_at=now()+interval '50 minutes',
              response_deadline=now()-interval '20 minutes' WHERE id=?
            """,id);
        engagement.enqueueDue();
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id=? AND event_key LIKE 'start:%'
            """,Integer.class,first.memberId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id IN (?,?) AND event_key LIKE 'start:%'
            """,Integer.class,owner.memberId,second.memberId)).isZero();
    }

    @Test void unansweredRemindersAreSuppressedWithinTwelveHoursOfDeadline() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Late reminder",3));
        jdbc.update("""
            UPDATE recruitment SET created_at=now()-interval '30 hours',
              response_deadline=now()+interval '11 hours' WHERE id=?
            """,id);
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id=? AND event_key LIKE 'unanswered:%'
            """,Integer.class,owner.memberId)).isZero();
    }

    @Test void missedFirstReminderCannotCreateTwoSimultaneousNotifications() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Delayed reminder",3));
        jdbc.update("UPDATE recruitment SET created_at=now()-interval '120 hours' WHERE id=?",id);
        engagement.enqueueDue();
        engagement.enqueueDue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification
            WHERE recipient_id=? AND event_key LIKE 'unanswered:%'
            """,Integer.class,owner.memberId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM in_app_notification WHERE recipient_id=? AND event_key=?
            """,Integer.class,owner.memberId,"unanswered:"+id+":2")).isZero();
    }

    @Test void concurrentLastSeatProducesOneSuccessAndOneConflict() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("One seat",1));
        var pool=Executors.newFixedThreadPool(2);
        var gate=new CountDownLatch(1);
        try {
            Future<Integer> a=pool.submit(()->{gate.await();return voteStatus(first,id,"PARTICIPATING");});
            Future<Integer> b=pool.submit(()->{gate.await();return voteStatus(second,id,"PARTICIPATING");});
            gate.countDown();
            assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(200,409);
        } finally {pool.shutdownNow();}
        assertThat(jdbc.queryForObject("""
            select count(*) from recruitment_response where recruitment_id=? and response='PARTICIPATING'
            """,Integer.class,id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            select count(*) from in_app_notification where type='RECRUITMENT'
              and event_key=?
            """,Integer.class,"recruitment-full:"+id)).isGreaterThanOrEqualTo(1);
    }

    @Test void withdrawalReopensSeatAndRepeatedResponseDoesNotIncreaseVersion() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Open again",1));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(jdbc.queryForObject("select version from recruitment where id=?",Long.class,id)).isEqualTo(1);
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(409);
        assertThat(voteStatus(first,id,"DECLINED")).isEqualTo(200);
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(jdbc.queryForObject("""
            select count(*) from recruitment_response where recruitment_id=? and response='PARTICIPATING'
            """,Integer.class,id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            select count(*) from in_app_notification where event_key=?
            """,Integer.class,"recruitment-full:"+id)).isEqualTo(1);
    }

    @Test void onlyAuthorEditsAndCloseOrDeleteRequiresOwnerOrAuthor() throws Exception {
        long id=create(first,UUID.randomUUID().toString(),form("Team",2));
        mvc.perform(body(auth(patch(uri(first,id)),second),Map.of(
            "title","No","description","","startsAt",form("tmp",2).get("startsAt"),
            "responseDeadline",form("tmp",2).get("responseDeadline"),"capacity",2,"version",0)))
            .andExpect(status().isForbidden());
        var form=form("Changed",2);
        var update=new HashMap<>(form);
        update.put("version",0);
        mvc.perform(body(auth(patch(uri(first,id)),first),update))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1));
        mvc.perform(body(auth(patch(uri(first,id)),first),update))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("VERSION_CONFLICT"));
        mvc.perform(auth(post(uri(first,id)+"/close"),second)).andExpect(status().isForbidden());
        mvc.perform(auth(post(uri(first,id)+"/close"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(post(uri(first,id)+"/close"),owner)).andExpect(status().isNoContent());
        assertThat(voteStatus(second,id,"UNDECIDED")).isEqualTo(409);
        mvc.perform(auth(delete(uri(first,id)),second)).andExpect(status().isForbidden());
        mvc.perform(auth(delete(uri(first,id)),first)).andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(first,id)),first)).andExpect(status().isNotFound());
    }

    @Test void removedParticipantFreesCapacityWithoutResendingFullEvent() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("After removal",1));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        groups.removeMember(owner.groupId,first.memberId,
            new MemberPrincipal(owner.memberId,owner.groupId,"Host",GroupRole.OWNER));
        mvc.perform(auth(get(uri(owner,id)),owner))
            .andExpect(jsonPath("$.participatingCount").value(0))
            .andExpect(jsonPath("$.availableSeats").value(1));
        assertThat(voteStatus(second,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where event_key=?",
            Integer.class,"recruitment-full:"+id)).isEqualTo(1);
    }

    @Test void reducingCapacityToCurrentParticipantsNotifiesFullOnlyOnce() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Capacity reduction",2));
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(200);
        var detail=json.readTree(mvc.perform(auth(get(uri(owner,id)),owner)).andReturn()
            .getResponse().getContentAsByteArray());
        var changes=new HashMap<String,Object>();
        changes.put("title",detail.get("title").asText());
        changes.put("description",detail.get("description").asText());
        changes.put("startsAt",detail.get("startsAt").asText());
        changes.put("responseDeadline",detail.get("responseDeadline").asText());
        changes.put("capacity",1);
        changes.put("version",detail.get("version").asLong());
        mvc.perform(body(auth(patch(uri(owner,id)),owner),changes))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("FULL"));
        assertThat(jdbc.queryForObject(
            "select count(*) from in_app_notification where event_key=?",Integer.class,
            "recruitment-full:"+id)).isEqualTo(1);
    }

    @Test void manualClosureKeepsAllResponseCountsAndReasonAfterDeadline() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Final results",3));
        assertThat(voteStatus(owner,id,"PARTICIPATING")).isEqualTo(200);
        assertThat(voteStatus(first,id,"DECLINED")).isEqualTo(200);
        assertThat(voteStatus(second,id,"UNDECIDED")).isEqualTo(200);
        mvc.perform(auth(post(uri(owner,id)+"/close"),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(uri(owner,id)),owner))
            .andExpect(jsonPath("$.closeReason").value("MANUAL"))
            .andExpect(jsonPath("$.responseCounts.PARTICIPATING").value(1))
            .andExpect(jsonPath("$.responseCounts.DECLINED").value(1))
            .andExpect(jsonPath("$.responseCounts.UNDECIDED").value(1))
            .andExpect(jsonPath("$.responseMembers.PARTICIPATING[0].nickname").value("Host"))
            .andExpect(jsonPath("$.responseMembers.DECLINED[0].nickname").value("A"))
            .andExpect(jsonPath("$.responseMembers.UNDECIDED[0].nickname").value("B"));
        // Advance the persisted historical dates together to model a later read.
        jdbc.update("update recruitment set response_deadline=now()-interval '1 hour', updated_at=now()-interval '2 hours' where id=?",id);
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(jsonPath("$.closeReason").value("MANUAL"));
        groups.removeMember(owner.groupId,first.memberId,
            new MemberPrincipal(owner.memberId,owner.groupId,"Host",GroupRole.OWNER));
        mvc.perform(auth(get(uri(owner,id)),owner))
            .andExpect(jsonPath("$.responseCounts.DECLINED").value(1))
            .andExpect(jsonPath("$.responseMembers.DECLINED").isEmpty());
    }

    @Test void deadlineExpiryRejectsVotesEvenBeforeSchedulerAndClosesOnce() throws Exception {
        long id=create(owner,UUID.randomUUID().toString(),form("Deadline",3));
        jdbc.update("update recruitment set response_deadline=now()-interval '1 second' where id=?",id);
        assertThat(voteStatus(first,id,"PARTICIPATING")).isEqualTo(409);
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(jsonPath("$.status").value("CLOSED"))
            .andExpect(jsonPath("$.closeReason").value("DEADLINE"));
        service.closeExpired();
        service.closeExpired();
        mvc.perform(auth(get(uri(owner,id)),owner)).andExpect(jsonPath("$.closeReason").value("DEADLINE"));
        assertThat(jdbc.queryForObject("select status from recruitment where id=?",String.class,id)).isEqualTo("CLOSED");
        assertThat(jdbc.queryForObject("""
            select count(*) from in_app_notification where event_key=?
            """,Integer.class,"recruitment-closed:"+id)).isEqualTo(1);
    }
}
