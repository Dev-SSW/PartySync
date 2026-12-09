package github.partysync;

import java.util.*;
import java.util.concurrent.*;
import github.partysync.group.*;
import github.partysync.groupmember.*;
import github.partysync.account.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import github.partysync.groupmember.auth.*;
import github.partysync.common.ApiException;
import github.partysync.support.TestDatabaseInitializer;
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
class PartyManagementIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate jdbc;
    @Autowired MemberTokenService tokens;
    @Autowired AccountDeletionService accountDeletion;
    @Autowired PasswordEncoder passwordEncoder;
    @MockitoSpyBean GroupMemberRepository memberRepository;
    @MockitoSpyBean PartyDeletionRepository deletion;
    Access owner, member, other;
    String invite;
    long category, postId, commentId;
    Long userId;
    List<Long> created;

    @BeforeEach void setup() throws Exception {
        created = new ArrayList<>();
        var value = groups.create(new GroupRequests.Create("Party 3B", "Introduction", "Owner"));
        owner = access(value); invite = value.inviteCode(); created.add(owner.groupId);
        var joined = groups.join(new GroupRequests.Join(invite, "Member"));
        member = new Access(owner.groupId, joined.member().memberId(), joined.memberAccessToken(), GroupRole.MEMBER);
        value = groups.create(new GroupRequests.Create("Other party", "Preserve", "Other owner"));
        other = access(value); created.add(other.groupId);
        category = node(mvc.perform(body(auth(post(base(owner)+"/categories"), owner), Map.of("name", "Category"))).andExpect(status().isCreated()).andReturn()).get("categoryId").asLong();
        postId = node(mvc.perform(body(auth(post(base(owner)+"/posts"), member), Map.of("categoryId",category,"title","Keep","content","History"))).andExpect(status().isCreated()).andReturn()).get("postId").asLong();
        commentId = node(mvc.perform(body(auth(post(base(owner)+"/posts/"+postId+"/comments"),member), Map.of("content","Historical comment"))).andExpect(status().isCreated()).andReturn()).get("commentId").asLong();
        mvc.perform(body(auth(put("/api/members/me/weekly-availability"),member), Map.of("slots",List.of(Map.of("dayOfWeek","MONDAY","startMinute",1080,"endMinute",1200))))).andExpect(status().isOk());
        mvc.perform(body(auth(put("/api/members/me/availability-overrides/2026-12-07"),member), Map.of("slots",List.of(Map.of("startMinute",1110,"endMinute",1200))))).andExpect(status().isOk());
    }
    @AfterEach void cleanup() {
        reset(deletion);
        reset(memberRepository);
        for (long id : created) deletionCleanup(id);
        if (userId != null) {
            jdbc.update("delete from account_refresh_token where user_session_id in (select id from user_session where user_id=?)",userId);
            jdbc.update("delete from user_session where user_id=?",userId);
            jdbc.update("delete from user_account where id=?",userId);
        }
    }
    void deletionCleanup(long id) {
        jdbc.update("delete from push_delivery where actor_id in(select id from group_member where group_id=?)",id);
        jdbc.update("delete from push_subscription where group_member_id in(select id from group_member where group_id=?)",id);
        jdbc.update("delete from member_session where group_member_id in(select id from group_member where group_id=?)",id);
        jdbc.update("delete from weekly_availability where group_member_id in(select id from group_member where group_id=?)",id);
        jdbc.update("delete from availability_override where group_member_id in(select id from group_member where group_id=?)",id);
        jdbc.update("delete from post where group_id=?",id);
        jdbc.update("delete from game_category where group_id=?",id);
        jdbc.update("delete from group_member where group_id=?",id);
        jdbc.update("delete from groups where id=?",id);
    }

    @Test void twoSimultaneousOwnerTransfersCannotCreateTwoActiveOwners() throws Exception {
        var joined=groups.join(new GroupRequests.Join(invite,"Alternative"));
        Long alternativeId=joined.member().memberId();
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->{start.await();return outcome(()->groups.transferOwner(owner.groupId,member.memberId,principal(owner)));});
            var second=pool.submit(()->{start.await();return outcome(()->groups.transferOwner(owner.groupId,alternativeId,principal(owner)));});
            start.countDown();
            assertThat(List.of(first.get(15,TimeUnit.SECONDS),second.get(15,TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder("OK","FORBIDDEN");
        }
        assertThat(jdbc.queryForObject("select count(*) from group_member where group_id=? and active=true and role='OWNER'",
            Integer.class,owner.groupId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select role from group_member where id=?",String.class,owner.memberId)).isEqualTo("MEMBER");
        assertThat(jdbc.queryForObject("select id from group_member where group_id=? and active=true and role='OWNER'",
            Long.class,owner.groupId)).isIn(member.memberId,alternativeId);
    }

    @Test void transferRacingMemberLeaveNeverLosesTheOnlyOwner() throws Exception {
        var start=new CountDownLatch(1);
        String transferOutcome, leaveOutcome;
        try(var pool=Executors.newFixedThreadPool(2)) {
            var transfer=pool.submit(()->{start.await();return outcome(()->groups.transferOwner(owner.groupId,member.memberId,principal(owner)));});
            var leave=pool.submit(()->{start.await();return outcome(()->groups.leave(owner.groupId,principal(member)));});
            start.countDown();
            transferOutcome=transfer.get(15,TimeUnit.SECONDS);
            leaveOutcome=leave.get(15,TimeUnit.SECONDS);
        }
        assertThat(transferOutcome).isIn("OK","OWNER_TARGET_INVALID");
        assertThat(leaveOutcome).isIn("OK","OWNER_TRANSFER_REQUIRED");
        assertThat(transferOutcome.equals("OK") && leaveOutcome.equals("OK")).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from group_member where group_id=? and active=true and role='OWNER'",
            Integer.class,owner.groupId)).isEqualTo(1);
        if (transferOutcome.equals("OK")) {
            assertThat(jdbc.queryForObject("select role from group_member where id=?",String.class,member.memberId)).isEqualTo("OWNER");
        } else {
            assertThat(jdbc.queryForObject("select role from group_member where id=?",String.class,owner.memberId)).isEqualTo("OWNER");
        }
    }

    @Test void accountDeletionRollsBackAllPartiesIfSecondLeaveFails() throws Exception {
        linkTwoParties();
        var successor=groups.join(new GroupRequests.Join(
            jdbc.queryForObject("select invite_code from groups where id=?",String.class,other.groupId),"Successor"));
        groups.transferOwner(owner.groupId,member.memberId,principal(owner));
        groups.transferOwner(other.groupId,successor.member().memberId(),principal(other));
        String password="multi-group-deletion-password";
        jdbc.update("update user_account set password_hash=? where id=?",passwordEncoder.encode(password),userId);
        String login=jdbc.queryForObject("select login_id from user_account where id=?",String.class,userId);
        Long sessionId=jdbc.queryForObject("select id from user_session where user_id=?",Long.class,userId);
        var before=snapshot();
        doThrow(new IllegalStateException("Injected second party failure"))
            .when(memberRepository).findForAvailabilityUpdate(other.memberId);
        try {
            assertThatThrownBy(()->accountDeletion.delete(new AccountPrincipal(userId,sessionId,login),password))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("second party failure");
        } finally {
            reset(memberRepository);
        }
        assertThat(snapshot()).isEqualTo(before);
        assertThat(jdbc.queryForObject("select count(*) from group_member where id in (?,?) and active=true",
            Integer.class,owner.memberId,other.memberId)).isEqualTo(2);
        assertThat(jdbc.queryForObject("select count(*) from user_session where user_id=? and revoked_at is null",
            Integer.class,userId)).isEqualTo(1);
    }

    @Test void accountWithdrawalRechecksOwnerAfterConcurrentTransfer() throws Exception {
        String login="race_"+UUID.randomUUID().toString().replace("-","").substring(0,16);
        String password="concurrency-test-password-2026";
        userId=jdbc.queryForObject(
            "insert into user_account(login_id,password_hash,created_at,updated_at) values(?,?,now(),now()) returning id",
            Long.class, login, passwordEncoder.encode(password));
        jdbc.update("update group_member set user_id=?,access_token_hash=null where id=?",userId,member.memberId);
        Long sessionId=jdbc.queryForObject(
            "insert into user_session(user_id,token_hash,created_at,expires_at) values(?,?,now(),now()+interval '1 day') returning id",
            Long.class,userId,tokens.hash("u_"+UUID.randomUUID()));
        var principal=new AccountPrincipal(userId,sessionId,login);
        var snapshotRead=new CountDownLatch(1);
        var resumeDeletion=new CountDownLatch(1);
        doAnswer(invocation->{
            // A Spring Data repository interface method has no callable Mockito "real method".
            // Read the same IDs directly so the latch is reliably triggered after the query.
            var ids=jdbc.query(
                "select id,group_id from group_member where user_id=? and active=true order by group_id,id",
                (rs,row)->new Object[]{rs.getLong(1),rs.getLong(2)},userId);
            snapshotRead.countDown();
            if(!resumeDeletion.await(15,TimeUnit.SECONDS))
                throw new AssertionError("Timed out before ownership transfer");
            return ids;
        }).when(memberRepository).findActiveMemberKeysForAccount(userId);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var withdrawal=pool.submit(()->outcome(()->accountDeletion.delete(principal,password)));
            try {
                assertThat(snapshotRead.await(15,TimeUnit.SECONDS)).isTrue();
                groups.transferOwner(owner.groupId,member.memberId,principal(owner));
            } finally { resumeDeletion.countDown(); }
            assertThat(withdrawal.get(15,TimeUnit.SECONDS)).isEqualTo("OWNER_TRANSFER_REQUIRED");
        }
        assertThat(jdbc.queryForObject(
            "select count(*) from group_member where group_id=? and active=true and role='OWNER'",
            Integer.class,owner.groupId)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
            "select role from group_member where id=?",String.class,member.memberId)).isEqualTo("OWNER");
        assertThat(jdbc.queryForObject(
            "select count(*) from user_account where id=?",Integer.class,userId)).isEqualTo(1);
    }

    @Test void ownerAndMemberCanRenameOnlyAuthenticatedSelfAndKeepAllReferences() throws Exception {
        var weekly = jdbc.queryForList("select * from weekly_availability where group_member_id=?",member.memberId);
        var overrides = jdbc.queryForList("select * from availability_override where group_member_id=?",member.memberId);
        var slots = jdbc.queryForList("select s.* from availability_override_slot s join availability_override o on o.id=s.availability_override_id where o.group_member_id=?",member.memberId);
        var post = jdbc.queryForMap("select * from post where id=?",postId);
        var comment = jdbc.queryForMap("select * from post_comment where id=?",commentId);
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","  Renamed  ","memberId",owner.memberId,"role","OWNER"))).andExpect(status().isOk()).andExpect(jsonPath("$.memberId").value(member.memberId)).andExpect(jsonPath("$.role").value("MEMBER")).andExpect(jsonPath("$.nickname").value("Renamed"));
        mvc.perform(auth(get("/api/members/me"),member)).andExpect(jsonPath("$.nickname").value("Renamed"));
        mvc.perform(body(auth(patch("/api/members/"+owner.memberId+"/nickname"),member),Map.of("nickname","Spoof"))).andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("select nickname from group_member where id=?",String.class,owner.memberId)).isEqualTo("Owner");
        assertThat(jdbc.queryForList("select * from weekly_availability where group_member_id=?",member.memberId)).isEqualTo(weekly);
        assertThat(jdbc.queryForList("select * from availability_override where group_member_id=?",member.memberId)).isEqualTo(overrides);
        assertThat(jdbc.queryForList("select s.* from availability_override_slot s join availability_override o on o.id=s.availability_override_id where o.group_member_id=?",member.memberId)).isEqualTo(slots);
        assertThat(jdbc.queryForMap("select * from post where id=?",postId)).isEqualTo(post);
        assertThat(jdbc.queryForMap("select * from post_comment where id=?",commentId)).isEqualTo(comment);
        mvc.perform(body(auth(patch("/api/members/me/nickname"),owner),Map.of("nickname","New owner"))).andExpect(status().isOk()).andExpect(jsonPath("$.role").value("OWNER"));
    }
    @Test void linkedRenameKeepsUserAndSessions() throws Exception {
        var linked = linkTwoParties();
        var membership = jdbc.queryForMap("select id,user_id,role,joined_at,active from group_member where id=?",owner.memberId);
        var sessions = jdbc.queryForList("select * from member_session where group_member_id=?",owner.memberId);
        mvc.perform(body(auth(patch("/api/members/me/nickname"),linked),Map.of("nickname","Linked rename"))).andExpect(status().isOk());
        assertThat(jdbc.queryForMap("select id,user_id,role,joined_at,active from group_member where id=?",owner.memberId)).isEqualTo(membership);
        assertThat(jdbc.queryForList("select * from member_session where group_member_id=?",owner.memberId)).isEqualTo(sessions);
        mvc.perform(auth(get("/api/members/me"),linked)).andExpect(jsonPath("$.nickname").value("Linked rename"));
    }
    @Test void inactiveAuthorsAreDeletedWithParty() throws Exception {
        groups.removeMember(owner.groupId,member.memberId,principal(owner));
        groups.delete(owner.groupId,principal(owner),new GroupRequests.Delete("Party 3B"));
        assertPartyGone();
    }
    @Test void nicknameConflictIsPartyScopedAndNoopAllowed() throws Exception {
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","Owner"))).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("NICKNAME_CONFLICT"));
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","Member"))).andExpect(status().isOk());
        mvc.perform(body(auth(patch("/api/members/me/nickname"),other),Map.of("nickname","Member"))).andExpect(status().isOk());
    }
    @ParameterizedTest @ValueSource(strings={"", " ", "\t\n", "long"})
    void invalidNicknamesRejected(String value) throws Exception {
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname",value.equals("long")?"a".repeat(51):value))).andExpect(status().isBadRequest());
    }
    @Test void nicknameMaximumAndNfcConflict() throws Exception {
        mvc.perform(body(auth(patch("/api/members/me/nickname"),owner),Map.of("nickname","가"))).andExpect(status().isOk());
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","가"))).andExpect(status().isConflict());
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","a".repeat(50)))).andExpect(status().isOk());
    }
    @Test void partyUpdateAndDeleteRequireActualOwnerAndPartyBoundary() throws Exception {
        for (Access denied : List.of(member,other)) {
            mvc.perform(body(auth(patch(base(owner)),denied),Map.of("name","Denied","description","No"))).andExpect(status().isForbidden());
            mvc.perform(body(auth(delete(base(owner)),denied),Map.of("confirmationName","Party 3B"))).andExpect(status().isForbidden());
        }
        mvc.perform(body(auth(patch(base(owner)),owner),Map.of("name","Updated","description","Updated introduction"))).andExpect(status().isOk()).andExpect(jsonPath("$.name").value("Updated"));
        mvc.perform(auth(get(base(owner)),member)).andExpect(jsonPath("$.description").value("Updated introduction"));
    }
    @Test void partyValidationPreserves100And2000Limits() throws Exception {
        for (var input : List.of(Map.of("name"," ","description",""), Map.of("name","x".repeat(101),"description",""), Map.of("name","Valid","description","x".repeat(2001))))
            mvc.perform(body(auth(patch(base(owner)),owner),input)).andExpect(status().isBadRequest());
        mvc.perform(body(auth(patch(base(owner)),owner),Map.of("name","x".repeat(100),"description","x".repeat(2000)))).andExpect(status().isOk());
    }
    @Test void confirmationMustMatchCurrentExactNameAndFailedDeleteKeepsData() throws Exception {
        for (String value : List.of("party 3B","Party 3B "," Party 3B","Old name"))
            mvc.perform(body(auth(delete(base(owner)),owner),Map.of("confirmationName",value))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("PARTY_NAME_MISMATCH"));
        assertThat(count("post", "group_id", owner.groupId)).isEqualTo(1);
    }
    @Test void inviteAndKickPermissionsIncludingOtherOwnerAndSelf() throws Exception {
        mvc.perform(auth(get(base(owner)+"/invite"),member)).andExpect(status().isForbidden());
        mvc.perform(auth(get(base(owner)+"/invite"),other)).andExpect(status().isForbidden());
        mvc.perform(auth(get(base(owner)+"/invite"),owner)).andExpect(jsonPath("$.inviteCode").value(invite));
        mvc.perform(auth(delete(base(owner)+"/members/"+owner.memberId),owner)).andExpect(status().isForbidden());
        mvc.perform(auth(delete(base(owner)+"/members/"+member.memberId),member)).andExpect(status().isForbidden());
        assertThatThrownBy(() -> jdbc.update("update group_member set role='OWNER' where id=?",member.memberId))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    @Test void kickedAuthorReferencesArePreservedAndMayRejoin() throws Exception {
        mvc.perform(auth(delete(base(owner)+"/members/"+member.memberId),owner)).andExpect(status().isNoContent());
        assertThat(count("post", "author_id", member.memberId)).isEqualTo(1);
        assertThat(count("post_comment", "author_id", member.memberId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select nickname from group_member where id=?",String.class,member.memberId)).isEqualTo("탈퇴한 사용자");
        assertThat(count("weekly_availability","group_member_id",member.memberId)).isZero();
        assertThat(count("availability_override","group_member_id",member.memberId)).isZero();
        mvc.perform(body(auth(patch("/api/members/me/nickname"),member),Map.of("nickname","Return"))).andExpect(status().isUnauthorized());
        assertThat(groups.join(new GroupRequests.Join(invite,"Member")).member().memberId()).isNotEqualTo(member.memberId);
    }
    @Test void deleteCleansAllChildrenButPreservesSharedAccountAndOtherParty() throws Exception {
        var linked=linkTwoParties();
        var foreignBefore=foreignSnapshot();
        mvc.perform(body(auth(delete(base(owner)),linked),Map.of("confirmationName","Party 3B"))).andExpect(status().isNoContent());
        assertPartyGone();
        assertThat(foreignSnapshot()).isEqualTo(foreignBefore);
        assertThat(count("member_session","group_member_id",other.memberId)).isEqualTo(1);
        assertThat(count("push_subscription","group_member_id",other.memberId)).isEqualTo(1);
        assertThat(count("user_account","id",userId)).isEqualTo(1);
        assertThat(count("user_session","user_id",userId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from account_refresh_token where user_session_id in(select id from user_session where user_id=?)",Long.class,userId)).isEqualTo(1);
        mvc.perform(auth(get("/api/members/me"),linked)).andExpect(status().isUnauthorized());
        mvc.perform(auth(get("/api/members/me"),member)).andExpect(status().isUnauthorized());
        mvc.perform(auth(get("/api/members/me"),new Access(other.groupId,other.memberId,"m_"+"B".repeat(43),GroupRole.OWNER))).andExpect(status().isOk());
        mvc.perform(post("/api/groups/join").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("inviteCode",invite,"nickname","Deleted","ageConfirmed",true,"termsAgreed",true)))).andExpect(status().isNotFound());
        mvc.perform(body(auth(delete(base(owner)),linked),Map.of("confirmationName","Party 3B"))).andExpect(status().isUnauthorized());
    }
    @Test void failureAfterAllDeletesRollsBackEveryTable() throws Exception {
        var linked=linkTwoParties();
        var before=snapshot();
        doAnswer(call -> { call.callRealMethod(); throw new org.springframework.dao.DataIntegrityViolationException("Injected after SQL deletion"); }).when(org.springframework.test.util.AopTestUtils.<PartyDeletionRepository>getUltimateTargetObject(deletion)).deleteContents(owner.groupId);
        mvc.perform(body(auth(delete(base(owner)),linked),Map.of("confirmationName","Party 3B"))).andExpect(status().isInternalServerError());
        assertThat(snapshot()).isEqualTo(before);
        mvc.perform(auth(get("/api/members/me"),linked)).andExpect(status().isOk());
    }
    @Test void simultaneousRenamesHaveExactlyOneWinner() throws Exception {
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(() -> {start.await();return renameOutcome(owner,"Contended");});
            var second=pool.submit(() -> {start.await();return renameOutcome(member,"Contended");});
            start.countDown();
            assertThat(List.of(first.get(15,TimeUnit.SECONDS),second.get(15,TimeUnit.SECONDS))).containsExactlyInAnyOrder("OK","NICKNAME_CONFLICT");
        }
    }
    @Test void kickAndRenameSerializeWithoutResurrectingAuthor() throws Exception {
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var rename=pool.submit(() -> {start.await();return renameOutcome(member,"Race name");});
            var kick=pool.submit(() -> {start.await();groups.removeMember(owner.groupId,member.memberId,principal(owner));return true;});
            start.countDown();
            assertThat(kick.get(15,TimeUnit.SECONDS)).isTrue();
            assertThat(rename.get(15,TimeUnit.SECONDS)).isIn("OK","FORBIDDEN");
        }
        assertThat(jdbc.queryForObject("select nickname from group_member where id=?",String.class,member.memberId)).isEqualTo("탈퇴한 사용자");
        assertThat(count("post_comment","author_id",member.memberId)).isEqualTo(1);
    }
    @Test void deletionBlocksJoinRenameKickPostAndDuplicateDeleteUntilCommit() throws Exception {
        var entered=new CountDownLatch(1);var release=new CountDownLatch(1);
        doAnswer(call -> { entered.countDown(); if(!release.await(10,TimeUnit.SECONDS)) throw new IllegalStateException("Timed out"); return call.callRealMethod(); }).when(org.springframework.test.util.AopTestUtils.<PartyDeletionRepository>getUltimateTargetObject(deletion)).deleteContents(owner.groupId);
        try(var pool=Executors.newFixedThreadPool(6)) {
            var deleting=pool.submit(() -> {groups.delete(owner.groupId,principal(owner),new GroupRequests.Delete("Party 3B"));return true;});
            assertThat(entered.await(10,TimeUnit.SECONDS)).isTrue();
            var renaming=pool.submit(() -> renameOutcome(member,"Late"));
            var joining=pool.submit(() -> outcome(() -> groups.join(new GroupRequests.Join(invite,"Late join"))));
            var kicking=pool.submit(() -> outcome(() -> groups.removeMember(owner.groupId,member.memberId,principal(owner))));
            var duplicate=pool.submit(() -> outcome(() -> groups.delete(owner.groupId,principal(owner),new GroupRequests.Delete("Party 3B"))));
            var posting=pool.submit(() -> mvc.perform(body(auth(post(base(owner)+"/posts"),member),Map.of("categoryId",category,"title","Late","content","No orphan"))).andReturn().getResponse().getStatus());
            release.countDown();
            assertThat(deleting.get(15,TimeUnit.SECONDS)).isTrue();
            assertThat(renaming.get(15,TimeUnit.SECONDS)).isEqualTo("GROUP_NOT_FOUND");
            assertThat(joining.get(15,TimeUnit.SECONDS)).isEqualTo("INVITE_NOT_FOUND");
            assertThat(kicking.get(15,TimeUnit.SECONDS)).isEqualTo("GROUP_NOT_FOUND");
            assertThat(duplicate.get(15,TimeUnit.SECONDS)).isEqualTo("GROUP_NOT_FOUND");
            assertThat(posting.get(15,TimeUnit.SECONDS)).isIn(401,404);
        } finally { release.countDown(); }
        assertPartyGone();
    }
    @Test void leavingMemberPreservesHistoricalBoardPollTotalButAnonymizesVoter() throws Exception {
        jdbc.update("insert into board_poll(post_id,group_id,visibility,selection_mode,closes_at) values(?,?,'PUBLIC','SINGLE',now()+interval '7 days')",
            postId, member.groupId);
        Long optionId = jdbc.queryForObject(
            "insert into board_poll_option(post_id,position,label) values(?,0,'Choice') returning id",
            Long.class, postId);
        jdbc.update("insert into board_poll_ballot(post_id,group_id,member_id) values(?,?,?)",
            postId, member.groupId, member.memberId);
        jdbc.update("insert into board_poll_selection(post_id,member_id,option_id) values(?,?,?)",
            postId, member.memberId, optionId);
        mvc.perform(auth(delete(base(owner)+"/members/me"),member)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from board_poll_ballot where member_id=?",Integer.class,member.memberId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select count(*) from board_poll_selection where member_id=?",Integer.class,member.memberId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select nickname from group_member where id=?",String.class,member.memberId)).isEqualTo("탈퇴한 사용자");
        assertThat(jdbc.queryForObject("select count(*) from board_poll where post_id=?",Integer.class,postId)).isEqualTo(1);
    }
    @Test void memberCanLeaveAndKeepAuthoredPostHistory() throws Exception {
        mvc.perform(auth(delete(base(owner)+"/members/me"),member)).andExpect(status().isNoContent());
        mvc.perform(auth(get("/api/members/me"),member)).andExpect(status().isUnauthorized());
        assertThat(jdbc.queryForObject("select active from group_member where id=?",Boolean.class,member.memberId)).isFalse();
        assertThat(jdbc.queryForObject("select nickname from group_member where id=?",String.class,member.memberId)).isEqualTo("탈퇴한 사용자");
        assertThat(count("post","author_id",member.memberId)).isEqualTo(1);
        assertThat(count("weekly_availability","group_member_id",member.memberId)).isZero();
        assertThat(count("availability_override","group_member_id",member.memberId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from group_member where group_id=? and active and role='OWNER'",Integer.class,owner.groupId)).isEqualTo(1);
        assertThat(groups.join(new GroupRequests.Join(invite,"Member")).member().memberId()).isNotEqualTo(member.memberId);
    }

    @Test void ownerMustTransferBeforeLeavingAndTransferIsAtomic() throws Exception {
        mvc.perform(auth(delete(base(owner)+"/members/me"),owner)).andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("OWNER_TRANSFER_REQUIRED"));
        mvc.perform(body(auth(patch(base(owner)+"/owner"),member),Map.of("nextOwnerId",owner.memberId))).andExpect(status().isForbidden());
        mvc.perform(body(auth(patch(base(owner)+"/owner"),owner),Map.of("nextOwnerId",other.memberId))).andExpect(status().isConflict());
        mvc.perform(body(auth(patch(base(owner)+"/owner"),owner),Map.of("nextOwnerId",member.memberId))).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from group_member where group_id=? and active and role='OWNER'",Integer.class,owner.groupId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("select role from group_member where id=?",String.class,owner.memberId)).isEqualTo("MEMBER");
        assertThat(jdbc.queryForObject("select role from group_member where id=?",String.class,member.memberId)).isEqualTo("OWNER");
        mvc.perform(body(auth(patch(base(owner)+"/owner"),owner),Map.of("nextOwnerId",owner.memberId))).andExpect(status().isForbidden());
        mvc.perform(auth(delete(base(owner)+"/members/me"),owner)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from group_member where group_id=? and active and role='OWNER'",Integer.class,owner.groupId)).isEqualTo(1);
        mvc.perform(body(auth(delete(base(owner)),member),Map.of("confirmationName","Party 3B"))).andExpect(status().isNoContent());
    }

    String renameOutcome(Access who,String name) {return outcome(() -> groups.rename(principal(who),new GroupRequests.Nickname(name)));}
    String outcome(Runnable task) {try {task.run();return "OK";}catch(ApiException e){return e.getCode();}}
    Map<String,List<Map<String,Object>>> foreignSnapshot() {
        var result=new LinkedHashMap<String,List<Map<String,Object>>>();
        result.put("group",jdbc.queryForList("select * from groups where id=?",other.groupId));
        for(String table:List.of("group_member","post","post_comment","game_category")) result.put(table,jdbc.queryForList("select * from "+table+" where group_id=? order by id",other.groupId));
        for(String table:List.of("weekly_availability","availability_override","member_session","push_subscription")) result.put(table,jdbc.queryForList("select * from "+table+" where group_member_id=? order by id",other.memberId));
        result.put("slots",jdbc.queryForList("select s.* from availability_override_slot s join availability_override o on o.id=s.availability_override_id where o.group_member_id=? order by s.id",other.memberId));
        result.put("delivery",jdbc.queryForList("select * from push_delivery where actor_id=? order by id",other.memberId));
        return result;
    }
    Map<String,List<Map<String,Object>>> snapshot() {
        var result=new LinkedHashMap<String,List<Map<String,Object>>>();
        for(String table:List.of("groups","group_member","weekly_availability","availability_override","availability_override_slot","post","post_comment","game_category","member_session","push_subscription","push_delivery","user_account","user_session","account_refresh_token")) result.put(table,jdbc.queryForList("select * from "+table+" order by 1"));
        return result;
    }
    Access linkTwoParties() {
        userId=jdbc.queryForObject("insert into user_account(login_id,password_hash,created_at,updated_at) values(?, 'test',now(),now()) returning id",Long.class,"p3b_"+UUID.randomUUID().toString().replace("-","").substring(0,20));
        long parent=jdbc.queryForObject("insert into user_session(user_id,token_hash,created_at,expires_at) values(?,?,now(),now()+interval '1 day') returning id",Long.class,userId,tokens.hash("u_"+UUID.randomUUID()));
        jdbc.update("insert into account_refresh_token(token_hash,user_session_id,expires_at,persistent) values(?,?,now()+interval '1 day',true)",tokens.hash("refresh"+parent),parent);
        for(var who:List.of(owner,other)) {
            jdbc.update("update group_member set user_id=?,access_token_hash=null where id=?",userId,who.memberId);
            String raw="m_"+(who==owner?"A":"B").repeat(43);
            jdbc.update("insert into member_session(group_member_id,user_session_id,token_hash,created_at,expires_at) values(?,?,?,now(),now()+interval '1 hour')",who.memberId,parent,tokens.hash(raw));
            long subscription=jdbc.queryForObject("insert into push_subscription(group_member_id,user_session_id,endpoint_hash,endpoint,p256dh,auth) values(?,?,?,?,?,?) returning id",Long.class,who.memberId,parent,tokens.hash("endpoint"+who.memberId),"https://fcm.googleapis.com/test/"+who.memberId,"test","test");
            jdbc.update("insert into push_delivery(actor_id,subscription_id,due_at) values(?,?,now()+interval '1 hour')",who.memberId,subscription);
        }
        long foreignCategory=jdbc.queryForObject("insert into game_category(group_id,name,created_at) values(?,'Keep category',now()) returning id",Long.class,other.groupId);
        long foreignPost=jdbc.queryForObject("insert into post(group_id,game_category_id,author_id,title,content,created_at,updated_at) values(?,?,?,'Keep title','Keep body',now(),now()) returning id",Long.class,other.groupId,foreignCategory,other.memberId);
        jdbc.update("insert into post_comment(group_id,post_id,author_id,content,created_at,updated_at) values(?,?,?,'Keep comment',now(),now())",other.groupId,foreignPost,other.memberId);
        jdbc.update("insert into weekly_availability(group_member_id,day_of_week,start_minute,end_minute) values(?,'MONDAY',1080,1200)",other.memberId);
        long override=jdbc.queryForObject("insert into availability_override(group_member_id,target_date,created_at) values(?,'2026-12-07',now()) returning id",Long.class,other.memberId);
        jdbc.update("insert into availability_override_slot(availability_override_id,start_minute,end_minute) values(?,1080,1200)",override);
        return new Access(owner.groupId,owner.memberId,"m_"+"A".repeat(43),GroupRole.OWNER);
    }
    void assertPartyGone() {
        for(String table:List.of("groups","group_member","post","post_comment","game_category")) assertThat(count(table,table.equals("groups")?"id":"group_id",owner.groupId)).as(table).isZero();
        for(String table:List.of("weekly_availability","availability_override","member_session","push_subscription")) for(var who:List.of(owner,member)) assertThat(count(table,"group_member_id",who.memberId)).as(table).isZero();
        assertThat(jdbc.queryForObject("select count(*) from availability_override_slot s left join availability_override o on o.id=s.availability_override_id where o.id is null",Long.class)).isZero();
        assertThat(count("push_delivery","actor_id",owner.memberId)).isZero();
    }
    long count(String table,String column,long id){return jdbc.queryForObject("select count(*) from "+table+" where "+column+"=?",Long.class,id);}
    String base(Access a){return "/api/groups/"+a.groupId;}
    Access access(GroupResponses.Created v){return new Access(v.group().groupId(),v.member().memberId(),v.memberAccessToken(),GroupRole.OWNER);}
    MemberPrincipal principal(Access a){return new MemberPrincipal(a.memberId,a.groupId,"Ignored client nickname",a.role);}
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request,Access a){return request.header("Authorization","Bearer "+a.token);}
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request,Object value){return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(value));}
    JsonNode node(MvcResult result){return json.readTree(result.getResponse().getContentAsByteArray());}
    record Access(long groupId,long memberId,String token,GroupRole role){@Override public String toString(){return "Access[redacted]";}}
}
