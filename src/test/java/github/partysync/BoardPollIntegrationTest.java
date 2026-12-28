package github.partysync;

import github.partysync.group.*;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.post.BoardPollService;
import github.partysync.post.PostService;
import github.partysync.recruitment.RecruitmentService;
import github.partysync.common.ApiException;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.http.MediaType;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.*;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties="app.push.dispatch-enabled=false")
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class BoardPollIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @MockitoSpyBean JdbcTemplate jdbc;
    @Autowired BoardPollService polls;
    @Autowired PostService posts;
    @Autowired RecruitmentService recruitments;
    @Autowired TransactionTemplate transactions;
    @Autowired github.partysync.post.BoardPollRetentionCleanup retention;

    record Access(long groupId,long memberId,String token) {}
    Access owner,first,second,foreign;
    long categoryId;

    @BeforeEach void prepare() throws Exception {
        var created=groups.create(new GroupRequests.Create("Polls",null,"Host"));
        owner=new Access(created.group().groupId(),created.member().memberId(),created.memberAccessToken());
        var joined=groups.join(new GroupRequests.Join(created.inviteCode(),"Alice"));
        first=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        joined=groups.join(new GroupRequests.Join(created.inviteCode(),"Bob"));
        second=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        var outside=groups.create(new GroupRequests.Create("Foreign polls",null,"Outside"));
        foreign=new Access(outside.group().groupId(),outside.member().memberId(),outside.memberAccessToken());
        categoryId=node(mvc.perform(body(auth(post(base(owner)+"/categories"),owner),
            Map.of("name","Game"))).andExpect(status().isCreated()).andReturn()
            .getResponse().getContentAsByteArray()).get("categoryId").asLong();
    }
    @AfterEach void clean() {
        jdbc.execute("truncate groups restart identity cascade");
        jdbc.execute("truncate user_account restart identity cascade");
    }
    String base(Access actor) { return "/api/groups/"+actor.groupId; }
    String path(Access actor,long postId) { return base(actor)+"/posts/"+postId+"/poll"; }
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req,Access actor) {
        return req.header("Authorization","Bearer "+actor.token);
    }
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder req,Object payload) throws Exception {
        return req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(payload));
    }
    JsonNode node(byte[] bytes) throws Exception { return json.readTree(bytes); }
    Map<String,Object> poll(String visibility,String mode,List<String> options) {
        return Map.of("visibility",visibility,"selectionMode",mode,
            "closesAt",OffsetDateTime.now(ZoneOffset.UTC).plusDays(2).withNano(0).toString(),
            "options",options);
    }
    long create(Access actor,Object pollData) throws Exception {
        Map<String,Object> request=new LinkedHashMap<>();
        request.put("categoryId",categoryId);request.put("title","Game night");
        request.put("content","Where shall we play?");request.put("contentFormat","PLAIN");
        if(pollData!=null)request.put("poll",pollData);
        var out=mvc.perform(body(auth(post(base(actor)+"/posts"),actor),request))
            .andExpect(status().isCreated()).andReturn();
        return node(out.getResponse().getContentAsByteArray()).get("postId").asLong();
    }
    JsonNode detail(Access actor,long id) throws Exception {
        return node(mvc.perform(auth(get(path(actor,id)),actor)).andExpect(status().isOk())
                   .andReturn().getResponse().getContentAsByteArray());
    }
    long option(JsonNode poll,int index) { return poll.get("options").get(index).get("optionId").asLong(); }
    int vote(Access actor,long id,Long...choices) throws Exception {
        return mvc.perform(body(auth(put(path(actor,id)+"/my-vote"),actor),
                    Map.of("optionIds",List.of(choices)))).andReturn().getResponse().getStatus();
    }

    @Test void writesUseTheRoleCommittedDuringAnInFlightRequest() throws Exception {
        long poll = create(first, poll("PUBLIC", "SINGLE", List.of("Yes", "No")));
        long post = create(first, null);
        long authored = create(owner, null);
        var starts = OffsetDateTime.now(ZoneOffset.UTC).plusDays(3).withNano(0);
        var form = Map.of("title", "Party meetup", "description", "Test meeting", "capacity", 3,
            "startsAt", starts.toString(), "responseDeadline", starts.minusHours(2).toString());
        var created = mvc.perform(body(auth(post(base(first)+"/recruitments"), first)
            .header("Idempotency-Key", UUID.randomUUID().toString()), form))
            .andExpect(status().isCreated()).andReturn();
        long recruitment = node(created.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
        var oldOwner = new MemberPrincipal(owner.memberId, owner.groupId, "Host", GroupRole.OWNER);
        var newOwner = new MemberPrincipal(second.memberId, owner.groupId, "Bob", GroupRole.MEMBER);

        var beforeTransfer = new CountDownLatch(1);
        var transferCommitted = new CountDownLatch(1);
        try (var request = Executors.newSingleThreadExecutor()) {
            var inFlight = request.submit(() -> transactions.executeWithoutResult(status -> {
                assertThat(jdbc.queryForObject("select role from group_member where id=?", String.class, owner.memberId))
                    .isEqualTo("OWNER");
                beforeTransfer.countDown();
                try {
                    assertThat(transferCommitted.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(error);
                }
                polls.close(owner.groupId, poll, oldOwner);
            }));
            try {
                assertThat(beforeTransfer.await(10, TimeUnit.SECONDS)).isTrue();
                groups.transferOwner(owner.groupId, second.memberId, oldOwner);
            } finally {
                transferCommitted.countDown();
            }
            assertThatThrownBy(() -> inFlight.get(10, TimeUnit.SECONDS)).isInstanceOfSatisfying(ExecutionException.class,
                error -> assertThat(error.getCause()).isInstanceOfSatisfying(ApiException.class,
                    cause -> assertThat(cause.getStatus()).isEqualTo(HttpStatus.FORBIDDEN)));
        }

        assertForbidden(() -> posts.delete(owner.groupId, post, oldOwner));
        assertForbidden(() -> recruitments.close(owner.groupId, recruitment, oldOwner));
        assertForbidden(() -> recruitments.confirm(owner.groupId, recruitment, oldOwner));
        assertForbidden(() -> recruitments.delete(owner.groupId, recruitment, oldOwner));
        assertThat(detail(first, poll).get("closed").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from post where id=?", Long.class, post)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select status from recruitment where id=?", String.class, recruitment)).isEqualTo("OPEN");

        posts.delete(owner.groupId, authored, oldOwner);
        groups.leave(owner.groupId, oldOwner);
        assertForbidden(() -> posts.delete(owner.groupId, post, oldOwner));
        polls.close(owner.groupId, poll, newOwner);
        posts.delete(owner.groupId, post, newOwner);
        recruitments.confirm(owner.groupId, recruitment, newOwner);
        recruitments.close(owner.groupId, recruitment, newOwner);
        recruitments.delete(owner.groupId, recruitment, newOwner);
    }

    private void assertForbidden(ThrowingCallable action) {
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,
            error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test void aVoteCommittedBetweenReadsCannotChangeOnlyTheVoterList() throws Exception {
        long poll = create(owner, poll("PUBLIC", "SINGLE", List.of("Yes", "No")));
        long choice = option(detail(owner, poll), 0);
        var countsRead = new CountDownLatch(1);
        var voteCommitted = new CountDownLatch(1);
        var firstRead = new AtomicBoolean(true);
        doAnswer(invocation -> {
            Object rows = invocation.callRealMethod();
            if (firstRead.getAndSet(false)) {
                countsRead.countDown();
                assertThat(voteCommitted.await(10, TimeUnit.SECONDS)).isTrue();
            }
            return rows;
        }).when(jdbc).queryForList(contains("count(s.option_id) AS votes"), eq(poll));

        try (var reader = Executors.newSingleThreadExecutor()) {
            var inFlight = reader.submit(() -> detail(owner, poll));
            try {
                assertThat(countsRead.await(10, TimeUnit.SECONDS)).isTrue();
                assertThat(vote(first, poll, choice)).isEqualTo(200);
            } finally { voteCommitted.countDown(); }
            var before = inFlight.get(10, TimeUnit.SECONDS).at("/options/0");
            assertThat(before.get("voteCount").asInt()).isZero();
            assertThat(before.get("voters").size()).isZero();
        }
        var after = detail(owner, poll).at("/options/0");
        assertThat(after.get("voteCount").asInt()).isEqualTo(1);
        assertThat(after.get("voters").size()).isEqualTo(1);
    }

    @Test void dateOptionsAreVotableAndClosingTimeMustBeWithinTwoHoursAndSevenDays() throws Exception {
        var choices=List.of("2030-01-01","2030-01-02");
        var schedule=new LinkedHashMap<>(poll("PUBLIC","SINGLE",choices));
        var request=Map.of("categoryId",categoryId,"title","Date poll","content","Pick a day","contentFormat","PLAIN","poll",schedule);
        for(var invalid:List.of(OffsetDateTime.now().plusMinutes(119),OffsetDateTime.now().plusDays(8))) {
            schedule.put("closesAt",invalid.toString());
            mvc.perform(body(auth(post(base(owner)+"/posts"),owner),request)).andExpect(status().isBadRequest());
        }
        schedule.put("closesAt",OffsetDateTime.now().plusMinutes(121).toString());
        long id=create(owner,schedule);
        var stored=detail(first,id);
        assertThat(stored.get("options").get(0).get("label").asText()).isEqualTo(choices.getFirst());
        assertThat(vote(first,id,option(stored,0))).isEqualTo(200);
    }

    @Test void datePollRejectsTodayAndCapsDeadlineAtThePreviousDayInSeoul() throws Exception {
        var seoul=java.time.ZoneId.of("Asia/Seoul");
        var today=java.time.LocalDate.now(seoul);
        var first=today.plusDays(3);
        var schedule=new LinkedHashMap<>(poll("PUBLIC","SINGLE",List.of(first.toString(),first.plusDays(1).toString())));
        schedule.put("optionKind","date");
        var request=Map.of("categoryId",categoryId,"title","Date poll","content","Pick a day","contentFormat","PLAIN","poll",schedule);
        var cutoff=first.atStartOfDay(seoul).minusMinutes(5);
        schedule.put("closesAt",cutoff.plusMinutes(1).toOffsetDateTime().toString());
        mvc.perform(body(auth(post(base(owner)+"/posts"),owner),request)).andExpect(status().isBadRequest());
        schedule.put("closesAt",cutoff.toOffsetDateTime().toString());
        schedule.put("options",List.of(today.toString(),first.toString()));
        mvc.perform(body(auth(post(base(owner)+"/posts"),owner),request)).andExpect(status().isBadRequest());
        schedule.put("options",List.of(first.plusDays(1).toString(),first.toString()));
        create(owner,schedule);
    }

    @Test void boardPollNotificationsStayInInboxAndAreHiddenFromChat() throws Exception {
        long id=create(owner,poll("PUBLIC","SINGLE",List.of("A","B")));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM party_chat_message WHERE target_post_id=?",Integer.class,id)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM in_app_notification WHERE target_id=? AND type='BOARD_POLL'",Integer.class,id)).isPositive();
        jdbc.update("""
            INSERT INTO party_chat_message(group_id,sender_member_id,content,client_message_id,message_type,target_post_id)
            VALUES (?,?,?,?,'BOARD_POLL',?)
            """,owner.groupId,owner.memberId,"Old notification",java.util.UUID.randomUUID(),id);
        mvc.perform(auth(get(base(first)+"/chat/messages"),first)).andExpect(status().isOk())
            .andExpect(jsonPath("$.content.length()").value(0));
        mvc.perform(auth(get(base(first)+"/chat/unread-count"),first)).andExpect(jsonPath("$.count").value(0));
    }

    @Test void publicSingleVoteShowsNamesAndSameAnswerIsIdempotent() throws Exception {
        long id=create(owner,poll("PUBLIC","SINGLE",List.of("A","B")));
        JsonNode before=detail(first,id);
        assertThat(before.get("resultsVisible").asBoolean()).isTrue();
        long a=option(before,0),b=option(before,1);
        assertThat(vote(first,id,a)).isEqualTo(200);
        assertThat(vote(first,id,a)).isEqualTo(200);
        assertThat(detail(owner,id).get("options").get(0).get("voteCount").asInt()).isEqualTo(1);
        assertThat(detail(owner,id).get("options").get(0).get("voters").get(0).get("nickname").asText())
            .isEqualTo("Alice");
        assertThat(vote(first,id,b)).isEqualTo(200);
        assertThat(detail(owner,id).get("options").get(0).get("voteCount").asInt()).isZero();
        assertThat(detail(owner,id).get("options").get(1).get("voteCount").asInt()).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from board_poll_selection where post_id=?",
            Integer.class,id)).isEqualTo(1);
        assertThat(vote(second,id,a,b)).isEqualTo(400);
        assertThat(vote(second,id,a,a)).isEqualTo(400);
    }

    @Test void publicPollKeepsHistoricalTotalsButMasksKickedMemberIdentity() throws Exception {
        long id=create(owner,poll("PUBLIC","SINGLE",List.of("Option A","Option B")));
        long choice=option(detail(first,id),0);
        assertThat(vote(first,id,choice)).isEqualTo(200);
        groups.removeMember(owner.groupId(),first.memberId(),
            new MemberPrincipal(owner.memberId(),owner.groupId(),"Host",GroupRole.OWNER));
        JsonNode publicView=detail(owner,id);
        assertThat(publicView.get("options").get(0).get("voteCount").asInt()).isEqualTo(1);
        assertThat(publicView.get("options").get(0).get("voters").get(0).get("nickname").asText())
            .isEqualTo("탈퇴한 사용자");
    }

    @Test void anonymousResultsShowAggregateCountsBeforeDeadlineButNeverExposeNames() throws Exception {
        long id=create(owner,poll("ANONYMOUS","MULTIPLE",List.of("Friday","Saturday","Sunday")));
        JsonNode original=detail(first,id);
        long a=option(original,0),b=option(original,1),c=option(original,2);
        assertThat(vote(first,id,a,b)).isEqualTo(200);
        assertThat(vote(second,id,c)).isEqualTo(200);
        JsonNode authorView=detail(owner,id);
        assertThat(authorView.get("resultsVisible").asBoolean()).isTrue();
        assertThat(authorView.get("ballotCount").asInt()).isEqualTo(2);
        assertThat(authorView.get("options").get(0).get("voteCount").asInt()).isEqualTo(1);
        assertThat(authorView.get("options").get(1).get("voteCount").asInt()).isEqualTo(1);
        for(JsonNode item:authorView.get("options")) assertThat(item.get("voters").size()).isZero();
        assertThat(authorView.get("myOptionIds").size()).isZero();
        assertThat(detail(first,id).get("myOptionIds").size()).isEqualTo(2);
        assertThat(vote(first,id,a,c)).isEqualTo(200);
        jdbc.update("update board_poll set closes_at=now()-interval '1 second' where post_id=?",id);
        JsonNode closed=detail(owner,id);
        assertThat(closed.get("closed").asBoolean()).isTrue();
        assertThat(closed.get("resultsVisible").asBoolean()).isTrue();
        assertThat(closed.get("ballotCount").asInt()).isEqualTo(2);
        assertThat(closed.get("options").get(0).get("voteCount").asInt()).isEqualTo(1);
        for(JsonNode item:closed.get("options")) assertThat(item.get("voters").size()).isZero();
        assertThat(vote(first,id,a)).isEqualTo(409);
        polls.notifyExpiredPolls();polls.notifyExpiredPolls();
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where event_key=?",
            Integer.class,"board-poll-closed:"+id)).isEqualTo(3);
    }

    @Test void onlyAuthorOrOwnerMayManuallyClosePollAndNotifyOnce() throws Exception {
        long id=create(first,poll("ANONYMOUS","SINGLE",List.of("Yes","No")));
        long choice=option(detail(first,id),0);
        assertThat(vote(second,id,choice)).isEqualTo(200);
        mvc.perform(auth(patch(path(first,id)+"/close"),second))
            .andExpect(status().isForbidden());
        assertThat(detail(owner,id).get("closed").asBoolean()).isFalse();
        mvc.perform(auth(patch(path(first,id)+"/close"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closed").value(true))
            .andExpect(jsonPath("$.ballotCount").value(1))
            .andExpect(jsonPath("$.options[0].voters").isEmpty());
        assertThat(vote(second,id,choice)).isEqualTo(409);
        mvc.perform(auth(patch(path(first,id)+"/close"),first))
            .andExpect(status().isOk()).andExpect(jsonPath("$.closed").value(true));
        polls.notifyExpiredPolls();
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where event_key=?",
            Integer.class,"board-poll-closed:"+id)).isEqualTo(2);
        mvc.perform(auth(patch(path(foreign,id)+"/close"),foreign))
            .andExpect(status().isNotFound());
    }

    @Test void invalidChoicesAndGroupSpoofingAreRejectedWithoutUpdatingVote() throws Exception {
        long id=create(owner,poll("PUBLIC","MULTIPLE",List.of("A","B")));
        long outside=createForeignPostWithPoll();
        JsonNode original=detail(first,id);
        long a=option(original,0), foreignChoice=option(detail(foreign,outside),0);
        assertThat(vote(first,id,a)).isEqualTo(200);
        assertThat(vote(first,id,foreignChoice)).isEqualTo(400);
        assertThat(vote(first,id)).isEqualTo(400);
        assertThat(detail(first,id).get("myOptionIds").size()).isEqualTo(1);
        mvc.perform(auth(get(path(owner,id)),foreign)).andExpect(status().isForbidden());
        mvc.perform(auth(get(path(foreign,id)),foreign)).andExpect(status().isNotFound());
        mvc.perform(body(auth(put(path(owner,id)+"/my-vote"),foreign),
            Map.of("optionIds",List.of(a)))).andExpect(status().isForbidden());
    }

    /** Foreign group has its own category; a post's options cannot be cross-applied. */
    private long createForeignPostWithPoll() throws Exception {
        long category=node(mvc.perform(body(auth(post(base(foreign)+"/categories"),foreign),
            Map.of("name","Foreign game"))).andExpect(status().isCreated()).andReturn()
            .getResponse().getContentAsByteArray()).get("categoryId").asLong();
        var request=Map.of("categoryId",category,"title","Other","content","Different",
            "poll",poll("PUBLIC","SINGLE",List.of("A","B")));
        return node(mvc.perform(body(auth(post(base(foreign)+"/posts"),foreign),request))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray())
            .get("postId").asLong();
    }

    @Test void invalidPollRollsBackParentPostAndExistingPostCannotReplacePoll() throws Exception {
        int before=jdbc.queryForObject("select count(*) from post where group_id=?",
            Integer.class,owner.groupId);
        var invalid=Map.of("categoryId",categoryId,"title","Invalid","content","Body",
            "poll",poll("ANONYMOUS","SINGLE",List.of("Same","Same")));
        mvc.perform(body(auth(post(base(owner)+"/posts"),owner),invalid))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_POLL"));
        assertThat(jdbc.queryForObject("select count(*) from post where group_id=?",
            Integer.class,owner.groupId)).isEqualTo(before);
        long id=create(owner,poll("PUBLIC","SINGLE",List.of("A","B")));
        mvc.perform(body(auth(put(base(owner)+"/posts/"+id),owner),
            Map.of("categoryId",categoryId,"title","Edit","content","Body",
                "poll",poll("PUBLIC","SINGLE",List.of("X","Y")))))
            .andExpect(status().isBadRequest());
        assertThat(detail(owner,id).get("options").get(0).get("label").asText()).isEqualTo("A");
    }

    @Test void deletionCascadesBallotsAndOptionsWithoutBreakingOtherPosts() throws Exception {
        long id=create(owner,poll("PUBLIC","SINGLE",List.of("A","B")));
        long other=create(owner,poll("PUBLIC","MULTIPLE",List.of("X","Y")));
        vote(first,id,option(detail(first,id),0));
        mvc.perform(auth(delete(base(owner)+"/posts/"+id),owner)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from board_poll where post_id=?",Integer.class,id)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from board_poll_selection where post_id=?",Integer.class,id)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from board_poll where post_id=?",Integer.class,other)).isEqualTo(1);
    }

    @Test void closedPinnedPollAlwaysSortsLastBeforePagination() throws Exception {
        long active=create(owner,poll("PUBLIC","SINGLE",List.of("A","B")));
        long notice=create(owner,null);
        long ordinary=create(owner,null);
        long closed=create(owner,poll("PUBLIC","SINGLE",List.of("C","D")));
        for (long id : List.of(notice, closed)) {
            mvc.perform(body(auth(patch(base(owner)+"/posts/"+id+"/pin"),owner),Map.of("pinned",true)))
                .andExpect(status().isOk());
        }
        jdbc.update("update board_poll set closes_at=now()-interval '1 second' where post_id=?",closed);
        mvc.perform(auth(get(base(owner)+"/posts?page=0&size=2"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.content[0].postId").value(active))
            .andExpect(jsonPath("$.content[1].postId").value(notice))
            .andExpect(jsonPath("$.totalElements").value(4));
        mvc.perform(auth(get(base(owner)+"/posts?page=1&size=2"),owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.content[0].postId").value(ordinary))
            .andExpect(jsonPath("$.content[1].postId").value(closed))
            .andExpect(jsonPath("$.content[1].pollClosed").value(true));
    }

    @Test void retentionRemovesOnlyPollsAfterSixCalendarMonthsAndTheirRelations() throws Exception {
        long expired=create(owner,poll("PUBLIC","SINGLE",List.of("Old A","Old B")));
        long retained=create(owner,poll("PUBLIC","SINGLE",List.of("Recent A","Recent B")));
        long active=create(owner,poll("PUBLIC","SINGLE",List.of("Live A","Live B")));
        long ordinary=create(owner,null);
        assertThat(vote(first,expired,option(detail(first,expired),0))).isEqualTo(200);
        mvc.perform(body(auth(post(base(owner)+"/posts/"+expired+"/comments"),first),Map.of("content","Old comment")))
            .andExpect(status().isCreated());
        mvc.perform(body(auth(patch(base(owner)+"/posts/"+expired+"/pin"),owner),Map.of("pinned",true)))
            .andExpect(status().isOk());
        jdbc.update("update board_poll set closes_at=now()-interval '6 months'-interval '1 day' where post_id=?",expired);
        jdbc.update("update board_poll set closes_at=now()-interval '6 months'+interval '1 day' where post_id=?",retained);
        jdbc.update("update post set created_at=now()-interval '1 year' where id in (?,?)",active,ordinary);
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where group_id=? and target_id=? and type in ('BOARD_POLL','COMMENT','NOTICE')",
            Integer.class,owner.groupId,expired)).isGreaterThan(0);
        retention.purgeExpiredBoardPolls();
        retention.purgeExpiredBoardPolls();
        for(String table:List.of("post_comment","board_poll","board_poll_option","board_poll_ballot","board_poll_selection")) {
            assertThat(jdbc.queryForObject("select count(*) from "+table+" where post_id=?",Integer.class,expired)).isZero();
        }
        assertThat(jdbc.queryForObject("select count(*) from post where id=?",Integer.class,expired)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from in_app_notification where group_id=? and target_id=? and type in ('BOARD_POLL','COMMENT','NOTICE')",
            Integer.class,owner.groupId,expired)).isZero();
        for(long id:List.of(retained,active,ordinary)) {
            assertThat(jdbc.queryForObject("select count(*) from post where id=?",Integer.class,id)).isEqualTo(1);
        }
        mvc.perform(auth(get(base(owner)+"/categories"),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$[?(@.name == '공통')]").isNotEmpty());
    }

}
