package github.partysync;

import github.partysync.support.TestDatabaseInitializer;
import github.partysync.support.ServiceDataRetention;
import github.partysync.support.AccountModeration;
import github.partysync.account.AccountPrincipal;
import github.partysync.account.AccountErasureRecovery;
import github.partysync.account.AccountDeletionService;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"PARTYSYNC_ADMIN_USER_IDS=900001,900002",
    "app.auth.rate-limit.ip-attempts=10000","app.auth.rate-limit.login-attempts=1000"})
@ActiveProfiles("test")
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class AccountModerationIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder encoder;
    @Autowired ObjectMapper json;
    @Autowired ServiceDataRetention retention;
    @Autowired TransactionTemplate transactions;
    @Autowired AccountErasureRecovery erasures;
    @Autowired AccountDeletionService deletion;
    @MockitoSpyBean AccountModeration moderation;
    private static final String PASSWORD="Moderation-secure-2026!";
    private String adminToken;
    private static final UUID STREAM=UUID.randomUUID();
    private static final Path JOURNAL=fixtureJournal();

    private static Path fixtureJournal() {
        try {
            var path=Files.createTempDirectory("partysync-test-erasures");
            Files.writeString(path.resolve("journal.tsv"), emptyJournal());
            return path;
        } catch(java.io.IOException failure) { throw new java.io.UncheckedIOException(failure); }
    }
    private static String emptyJournal() { return "1\t"+STREAM+"\t1970-01-01T00:00:00Z\t0\t0\t0\n"; }
    @DynamicPropertySource static void erasurePath(DynamicPropertyRegistry properties) {
        properties.add("app.erasure.directory", JOURNAL::toString);
    }

    @BeforeEach void setup() throws Exception {
        erasures.verifyStartup(true);
        jdbc.update("""
            INSERT INTO user_account(id,login_id,password_hash,created_at,updated_at)
            VALUES(900001,'moderation_admin',?,localtimestamp,localtimestamp)
            """,encoder.encode(PASSWORD));
        adminToken=read(post("/api/auth/login"),null,Map.of("loginId","moderation_admin","password",PASSWORD),200)
            .get("accountAccessToken").asText();
    }
    @AfterEach void cleanup() throws Exception {
        jdbc.execute("TRUNCATE TABLE groups,user_account RESTART IDENTITY CASCADE");
        jdbc.execute("TRUNCATE TABLE account_erasure_receipt,account_erasure_guard");
        Files.writeString(JOURNAL.resolve("journal.tsv"),emptyJournal());
    }
    private JsonNode read(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder builder,
                          String token,Object body,int expected) throws Exception {
        if(token!=null)builder.header(HttpHeaders.AUTHORIZATION,"Bearer "+token);
        builder.header("X-PartySync-Client","web").contentType(MediaType.APPLICATION_JSON);
        if(body!=null)builder.content(json.writeValueAsString(body));
        MvcResult r=mvc.perform(builder).andExpect(status().is(expected)).andReturn();
        return json.readTree(r.getResponse().getContentAsString());
    }
    private JsonNode register(String login) throws Exception {
        return read(post("/api/auth/register"),null,Map.of(
            "loginId",login,"password",PASSWORD,"ageConfirmed",true,"termsAgreed",true),201);
    }
    private Map<String,Object> withdrawal(String login) {
        return Map.of("loginId",login,"reason","Identity verified for the withdrawal fixture.",
            "identityVerified",true,"confirmed",true);
    }

    @Test void administratorWithdrawalChecksAuthorityIdentityOwnershipAndDuplicateRequests() throws Exception {
        var target=register("withdraw_member");
        long id=target.at("/user/userId").asLong();
        String token=target.get("accountAccessToken").asText();
        var path="/api/service/admin/members/"+id+"/withdrawal";
        read(post(path),token,withdrawal("withdraw_member"),403);
        read(post("/api/service/admin/members/900001/withdrawal"),adminToken,withdrawal("moderation_admin"),403);
        read(post("/api/service/admin/members/900002/withdrawal"),adminToken,withdrawal("other_admin"),403);
        var incomplete=new java.util.HashMap<>(withdrawal("withdraw_member"));
        incomplete.put("identityVerified",false);
        read(post(path),adminToken,incomplete,400);
        read(post(path),adminToken,withdrawal("another_login"),400);

        var owns=register("withdraw_owner");
        read(post("/api/groups"),owns.get("accountAccessToken").asText(),Map.of("name","Owner fixture","ownerNickname","Host"),201);
        var blocked=read(post("/api/service/admin/members/"+owns.at("/user/userId").asLong()+"/withdrawal"),
            adminToken,withdrawal("withdraw_owner"),409);
        assertThat(blocked.get("code").asText()).isEqualTo("OWNER_TRANSFER_REQUIRED");

        var party=read(post("/api/groups"),adminToken,Map.of("name","Withdrawal fixture","ownerNickname","Host"),201);
        var membership=read(post("/api/account/groups/join"),token,
            Map.of("inviteCode",party.get("inviteCode").asText(),"nickname","Member"),201);
        String memberToken=membership.get("memberAccessToken").asText();
        long session=jdbc.queryForObject("SELECT id FROM user_session WHERE user_id=?",Long.class,id);
        read(post("/api/account/recovery-codes"),token,Map.of("password",PASSWORD),200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_refresh_token WHERE user_session_id=?",Integer.class,session)).isPositive();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_recovery_code WHERE user_id=?",Integer.class,id)).isPositive();
        jdbc.update("""
            INSERT INTO push_subscription(group_member_id,user_session_id,endpoint,endpoint_hash,p256dh,auth)
            VALUES(?,?,'https://fcm.googleapis.com/fcm/send/withdrawal-fixture',repeat('d',64),'p','a')
            """,membership.at("/member/memberId").asLong(),session);
        var journal=JOURNAL.resolve("journal.tsv");
        var saved=Files.readString(journal);
        try {
            Files.delete(journal);
            read(post(path),adminToken,withdrawal("withdraw_member"),500);
            read(get("/api/members/me"),memberToken,null,200);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM service_audit_log WHERE action='ACCOUNT_DELETE'",Integer.class)).isZero();
        } finally {Files.writeString(journal,saved);}
        read(post(path),adminToken,withdrawal("withdraw_member"),204);
        read(post(path),adminToken,withdrawal("withdraw_member"),404);
        read(get("/api/members/me"),memberToken,null,401);
        read(get("/api/account/me"),token,null,401);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_refresh_token WHERE user_session_id=?",Integer.class,session)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_recovery_code WHERE user_id=?",Integer.class,id)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM push_subscription WHERE user_session_id=?",Integer.class,session)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM service_audit_log WHERE action='ACCOUNT_DELETE'",Integer.class)).isEqualTo(1);
        assertThat(Files.readString(JOURNAL.resolve("journal.tsv"))).contains("\tADMIN\t","\tCOMMITTED").doesNotContain("withdraw_member");
    }

    @Test void recoveryReplaysSelfWithdrawalAndPreservesARecreatedLogin() throws Exception {
        Instant backupStart=Instant.now().minusSeconds(1);
        var original=register("recreated_login");
        long oldId=original.at("/user/userId").asLong();
        var identity=jdbc.queryForObject("SELECT erasure_identity FROM user_account WHERE id=?",UUID.class,oldId);
        var request=delete("/api/account").header("Origin","http://localhost");
        read(request,original.get("accountAccessToken").asText(),Map.of("password",PASSWORD),204);
        assertThat(Files.readString(JOURNAL.resolve("journal.tsv"))).contains("\tSELF\t","\tCOMMITTED");
        jdbc.update("DELETE FROM account_erasure_receipt");
        jdbc.update("UPDATE account_erasure_guard SET applied_through=0");
        jdbc.update("""
            INSERT INTO user_account(id,login_id,password_hash,created_at,updated_at,erasure_identity)
            VALUES (?,'recreated_login','fixture',now(),now(),?)
            """,oldId,identity);
        assertThatThrownBy(()->erasures.verifyStartup(true)).isInstanceOf(IllegalStateException.class);
        erasures.replay(backupStart,STREAM,0,deletion);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_account WHERE id=?",Integer.class,oldId)).isZero();
        var replacement=register("recreated_login");
        long newId=replacement.at("/user/userId").asLong();
        erasures.replay(backupStart,STREAM,0,deletion);
        assertThat(jdbc.queryForObject("SELECT erasure_identity FROM user_account WHERE id=?",UUID.class,newId)).isNotEqualTo(identity);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_erasure_receipt",Integer.class)).isEqualTo(1);
        erasures.verifyStartup(true);

        var journal=JOURNAL.resolve("journal.tsv");
        var valid=Files.readString(journal);
        try {
            Files.writeString(journal,valid.replace("\tCOMMITTED","\tPENDING"));
            assertThatThrownBy(()->erasures.replay(backupStart,STREAM,0,deletion)).isInstanceOf(IllegalStateException.class);
            Files.delete(journal);
            assertThatThrownBy(()->erasures.verifyStartup(true)).isInstanceOf(IllegalStateException.class);
        } finally {Files.writeString(journal,valid);}
        erasures.prune(Instant.now());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM account_erasure_receipt",Integer.class)).isZero();
        assertThatThrownBy(()->erasures.replay(backupStart,STREAM,0,deletion)).isInstanceOf(IllegalStateException.class);
        erasures.verifyStartup(true);
    }
    @Test void adminPagesReachOldAppealsAndNoticesAndRejectOtherAccounts() throws Exception {
        jdbc.update("""
            WITH users AS (
              INSERT INTO user_account(login_id,password_hash,created_at,updated_at)
              SELECT 'pagination_fixture_' || i,'fixture',now(),now() FROM generate_series(1,101) i RETURNING id
            ), restrictions AS (
              INSERT INTO service_account_restriction(user_id,reason,details)
              SELECT id,'ABUSE','Pagination fixture restriction' FROM users RETURNING id,user_id
            )
            INSERT INTO service_ticket(requester_user_id,kind,category,title,content,restriction_id,status,created_at)
            SELECT user_id,'INQUIRY','APPEAL','Appeal','Pagination fixture',id,
              CASE WHEN id=(select min(id) from restrictions) THEN 'RECEIVED' ELSE 'RESOLVED' END,now()
            FROM restrictions ORDER BY id
            """);
        jdbc.update("""
            INSERT INTO service_notice(title,content,published,created_at)
            SELECT 'Notice ' || i,'Pagination fixture',i=1,now() FROM generate_series(1,51) i
            """);
        var first = read(get("/api/service/admin/appeals/page").param("size","100"),adminToken,null,200);
        var last = read(get("/api/service/admin/appeals/page").param("page","1").param("size","100"),adminToken,null,200);
        assertThat(first.get("content").size()).isEqualTo(100);
        assertThat(last.get("content").size()).isEqualTo(1);
        long oldAppeal = last.at("/content/0/ticketId").asLong();
        assertThat(first.at("/content/99/ticketId").asLong()).isGreaterThan(oldAppeal);
        assertThat(read(get("/api/service/admin/appeals/page").param("pendingOnly","true"),adminToken,null,200).at("/content/0/ticketId").asLong()).isEqualTo(oldAppeal);
        read(post("/api/service/admin/appeals/"+oldAppeal+"/decision"), adminToken,
            Map.of("action","MAINTAIN","reason","Pagination fixture reviewed and recorded."),200);
        assertThat(read(get("/api/service/admin/appeals/page").param("pendingOnly","true"),adminToken,null,200).get("totalElements").asInt()).isZero();
        var olderNotice = read(get("/api/service/admin/notices/page").param("page","1"),adminToken,null,200);
        long noticeId = olderNotice.at("/content/0/id").asLong();
        assertThat(olderNotice.at("/content/0/title").asText()).isEqualTo("Notice 1");
        read(patch("/api/service/admin/notices/"+noticeId),adminToken,Map.of("title","Updated","content","Updated text","published",true),200);
        assertThat(read(get("/api/service/notices"),null,null,200).get(0).get("title").asText()).isEqualTo("Updated");
        mvc.perform(delete("/api/service/admin/notices/"+noticeId).header(HttpHeaders.AUTHORIZATION,"Bearer "+adminToken))
            .andExpect(status().isNoContent());
        assertThat(read(get("/api/service/admin/notices/page").param("page","1"),adminToken,null,200).get("content").size()).isZero();
        String ordinary = register("pagination_reader").get("accountAccessToken").asText();
        read(get("/api/service/admin/notices/page"),ordinary,null,403);
        read(get("/api/service/admin/appeals/page"),ordinary,null,403);
    }

    @Test void replyingToAMissingTicketUsesTheUsualNotFoundResponse() throws Exception {
        for(String status:java.util.List.of("RESOLVED","REJECTED","REVIEWING")) {
            read(patch("/api/service/admin/tickets/90000001"),adminToken,Map.of("status",status,"response","Test response"),404);
        }
    }
    @Test void simultaneousAccountAndPartyRequestsShareOneSupportLimit() throws Exception {
        var user = register("support_limit");
        long id = user.at("/user/userId").asLong();
        String token = user.get("accountAccessToken").asText();
        var group = read(post("/api/groups"), token, Map.of("name", "Support test", "ownerNickname", "Owner"), 201);
        String memberToken = group.get("memberAccessToken").asText();
        var form = Map.of("kind", "INQUIRY", "category", "OTHER", "title", "Support limit", "content", "Limit test");
        for (int i = 0; i < 4; i++) read(post("/api/service/tickets"), token, form, 201);

        var barrier = new CyclicBarrier(2);
        try (var requests = Executors.newFixedThreadPool(2)) {
            var accountRequest = requests.submit(() -> { barrier.await(10, TimeUnit.SECONDS); return ticketStatus(token, form); });
            var memberRequest = requests.submit(() -> { barrier.await(10, TimeUnit.SECONDS); return ticketStatus(memberToken, form); });
            assertThat(java.util.List.of(accountRequest.get(15, TimeUnit.SECONDS), memberRequest.get(15, TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(201, 429);
        }
        assertThat(jdbc.queryForObject("select count(*) from service_ticket where requester_user_id=?", Long.class, id)).isEqualTo(5);
        read(post("/api/service/tickets"), adminToken, form, 201);
        jdbc.update("update service_ticket set created_at=now()-interval '1 hour' where requester_user_id=? and id=(select min(id) from service_ticket where requester_user_id=?)", id, id);
        transactions.executeWithoutResult(status -> {
            try { assertThat(ticketStatus(token, form)).isEqualTo(201); }
            catch (Exception error) { throw new AssertionError(error); }
            status.setRollbackOnly();
        });
        read(post("/api/service/tickets"), token, form, 201);
        read(post("/api/service/tickets"), token, form, 429);
    }

    private int ticketStatus(String token, Object form) throws Exception {
        return mvc.perform(post("/api/service/tickets").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
            .header("X-PartySync-Client", "web").contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(form)))
            .andReturn().getResponse().getStatus();
    }
    @Test void alreadyAdmittedRequestCanFinishWhileLaterRequestsAreBlocked() throws Exception {
        var registered=register("race_account");
        long userId=registered.get("user").get("userId").asLong();
        String token=registered.get("accountAccessToken").asText();
        var approved=new CountDownLatch(1);
        var finish=new CountDownLatch(1);
        var first=new java.util.concurrent.atomic.AtomicBoolean(true);
        doAnswer(call->{
            boolean blocked=(boolean)call.callRealMethod();
            if(!blocked && first.compareAndSet(true,false)) {
                approved.countDown();
                if(!finish.await(10,TimeUnit.SECONDS)) throw new IllegalStateException("Admission fixture timed out");
            }
            return blocked;
        }).when(moderation).blocked(argThat(principal->principal instanceof AccountPrincipal a && a.userId()==userId));
        try(var worker=Executors.newSingleThreadExecutor()) {
            var admitted=worker.submit(()->read(get("/api/account/groups"),token,null,200));
            try {
                assertThat(approved.await(10,TimeUnit.SECONDS)).isTrue();
                read(post("/api/service/admin/members/"+userId+"/restrictions"),adminToken,
                    Map.of("reason","ABUSE","details","Request admission race fixture.","days",1),201);
                read(get("/api/account/groups"),token,null,403);
            } finally {finish.countDown();}
            assertThat(admitted.get(10,TimeUnit.SECONDS).isArray()).isTrue();
        }
    }

    @Test void guestJoinBlocksAnIdentifiedRestrictedAccountButAllowsASeparateAnonymousGuest() throws Exception {
        var registered=register("restricted_guest");
        long userId=registered.get("user").get("userId").asLong();
        String token=registered.get("accountAccessToken").asText();
        var party=read(post("/api/groups"),adminToken,Map.of("name","Guest fixture","ownerNickname","Host"),201);
        read(post("/api/service/admin/members/"+userId+"/restrictions"),adminToken,
            Map.of("reason","ABUSE","details","Identified guest join fixture.","days",1),201);
        var join=Map.of("inviteCode",party.get("inviteCode").asText(),"nickname","Guest",
            "ageConfirmed",true,"termsAgreed",true);
        read(post("/api/groups/join"),token,join,403);
        read(post("/api/groups/join"),null,join,201);
    }

    @Test void restrictionBlocksAccountAndLinkedPartyTokensButAllowsAppealAndRelease() throws Exception {
        JsonNode registered=register("reporter_"+UUID.randomUUID().toString().replace("-","").substring(0,10));
        String accountToken=registered.get("accountAccessToken").asText();
        long target=registered.get("user").get("userId").asLong();
        JsonNode created=read(post("/api/groups"),accountToken,Map.of(
            "name","Moderation party","ownerNickname","Owner"),201);
        String memberToken=created.get("memberAccessToken").asText();
        JsonNode restricted=read(post("/api/service/admin/members/"+target+"/restrictions"),adminToken,
            Map.of("reason","ABUSE","details","Repeated harassment after warning.","days",7),201);
        assertThat(restricted.get("userId").asLong()).isEqualTo(target);
        read(get("/api/account/me"),accountToken,null,200); // identity allowed for appeals
        read(get("/api/account/groups"),accountToken,null,403);
        read(get("/api/members/me"),memberToken,null,403);
        JsonNode personal=read(get("/api/service/restrictions/me"),accountToken,null,200);
        assertThat(personal.get("restricted").asBoolean()).isTrue();
        JsonNode appeal=read(post("/api/service/restrictions/appeal"),accountToken,
            Map.of("content","Please recheck the moderation evidence."),201);
        long ticket=appeal.get("ticketId").asLong();
        read(post("/api/service/restrictions/appeal"),accountToken,
            Map.of("content","Please recheck the moderation evidence."),409);
        JsonNode listed=read(get("/api/service/admin/appeals"),adminToken,null,200);
        assertThat(listed.size()).isEqualTo(1);
        assertThat(listed.get(0).get("ticketId").asLong()).isEqualTo(ticket);
        read(post("/api/service/admin/appeals/"+ticket+"/decision"),adminToken,
            Map.of("action","LIFT","reason","Review found the restriction was incorrect."),200);
        read(get("/api/account/groups"),accountToken,null,200);
        read(get("/api/members/me"),memberToken,null,200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM service_audit_log WHERE action in ('ACCOUNT_RESTRICT','APPEAL_LIFT')",
            Integer.class)).isEqualTo(2);
    }
    @Autowired github.partysync.notification.PushDeliveryRules pushRules;
    @Test void restrictionSuppressesAllQueuedActivityAndPreservesSubscriptionAndDeliveredReceipts() throws Exception {
        JsonNode registered=register("push_restrict_"+UUID.randomUUID().toString().replace("-","").substring(0,10));
        String accountToken=registered.get("accountAccessToken").asText();
        long userId=registered.get("user").get("userId").asLong();
        read(post("/api/groups"),accountToken,
            Map.of("name","Moderation push party","ownerNickname","Owner"),201);
        long memberId=jdbc.queryForObject("SELECT id FROM group_member WHERE user_id=?",Long.class,userId);
        long groupId=jdbc.queryForObject("SELECT group_id FROM group_member WHERE id=?",Long.class,memberId);
        long subscriptionId=jdbc.queryForObject("""
            INSERT INTO push_subscription(group_member_id,endpoint_hash,endpoint,p256dh,auth)
            VALUES(?,?,?,?,?) RETURNING id
            """,Long.class,memberId,"b".repeat(64),
            "https://fcm.googleapis.com/fcm/send/test-restriction","test-key","test-auth");
        jdbc.update("INSERT INTO push_delivery(actor_id,subscription_id,due_at) VALUES(?,?,now())",
            memberId,subscriptionId);
        long recruitmentId=jdbc.queryForObject("""
            INSERT INTO recruitment(group_id,author_member_id,title,description,starts_at,response_deadline,
                capacity,idempotency_key,payload_hash)
            VALUES(?,?,'Queue test','',now()+interval '3 days',now()+interval '1 day',4,?,?)
            RETURNING id
            """,Long.class,groupId,memberId,UUID.randomUUID(),"a".repeat(64));
        jdbc.update("""
            INSERT INTO recruitment_push_delivery(recruitment_id,group_id,subscription_id,event_key,kind)
            VALUES(?,?,?,'pending-recruitment','CREATED')
            """,recruitmentId,groupId,subscriptionId);
        jdbc.update("""
            INSERT INTO engagement_push_delivery(subscription_id,member_id,group_id,kind,event_key)
            VALUES(?,?,?,'START','pending-restriction-start')
            """,subscriptionId,memberId,groupId);
        jdbc.update("""
            INSERT INTO engagement_push_delivery(subscription_id,member_id,group_id,kind,event_key,sent_at,delivered_at)
            VALUES(?,?,?,'WEEKLY','already-delivered',now(),now())
            """,subscriptionId,memberId,groupId);
        assertThat(pushRules.mayDeliver(memberId)).isTrue();
        read(post("/api/service/admin/members/"+userId+"/restrictions"),adminToken,
            Map.of("reason","SPAM","details","Repeated unsolicited messages.","days",1),201);
        assertThat(pushRules.mayDeliver(memberId)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM push_subscription WHERE id=?",Integer.class,
            subscriptionId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM push_delivery WHERE subscription_id=?",
            Integer.class,subscriptionId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM recruitment_push_delivery WHERE subscription_id=?",
            Integer.class,subscriptionId)).isZero();
        assertThat(jdbc.queryForObject("""
            SELECT sent_at IS NOT NULL AND delivered_at IS NULL FROM engagement_push_delivery
            WHERE subscription_id=? AND event_key='pending-restriction-start'
            """,Boolean.class,subscriptionId)).isTrue();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM suppressed_push_event
            WHERE user_id=? AND event_key='pending-restriction-start'
            """,Long.class,userId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
            SELECT delivered_at IS NOT NULL FROM engagement_push_delivery
            WHERE subscription_id=? AND event_key='already-delivered'
            """,Boolean.class,subscriptionId)).isTrue();
        jdbc.update("UPDATE service_account_restriction SET ends_at=now()-interval '1 minute' WHERE user_id=?",userId);
        assertThat(pushRules.mayDeliver(memberId)).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM push_delivery WHERE subscription_id=?",
            Integer.class,subscriptionId)).isZero();
    }
    @Test void expiredAppealTicketCannotEnableAnotherAppealForTheSameRestriction() throws Exception {
        JsonNode registered=register("appeal_"+UUID.randomUUID().toString().replace("-","").substring(0,10));
        String userToken=registered.get("accountAccessToken").asText();
        long userId=registered.get("user").get("userId").asLong();
        JsonNode restricted=read(post("/api/service/admin/members/"+userId+"/restrictions"),adminToken,
            Map.of("reason","SPAM","details","Repeated unwanted solicitation."),201);
        long restrictionId=restricted.get("id").asLong();
        long ticket=read(post("/api/service/restrictions/appeal"),userToken,
            Map.of("content","Please review the available evidence in this account."),201).get("ticketId").asLong();
        read(post("/api/service/admin/appeals/"+ticket+"/decision"),adminToken,
            Map.of("action","MAINTAIN","reason","Review confirms the original restriction is valid."),200);

        jdbc.update("UPDATE service_ticket SET resolved_at=now()-interval '91 days' WHERE id=?",ticket);
        retention.purgeExpired();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM service_ticket WHERE id=?",Integer.class,ticket)).isZero();
        assertThat(jdbc.queryForObject("SELECT appealed_at IS NOT NULL FROM service_account_restriction WHERE id=?",
            Boolean.class,restrictionId)).isTrue();
        read(post("/api/service/restrictions/appeal"),userToken,
            Map.of("content","A second appeal after historical ticket retention."),409);
    }
    @Test void generalAndTargetedReportsPersistThroughApiAndAllowAdminReply() throws Exception {
        JsonNode registered=register("support_"+UUID.randomUUID().toString().replace("-","").substring(0,10));
        String accountToken=registered.get("accountAccessToken").asText();
        long userId=registered.get("user").get("userId").asLong();
        JsonNode accountReport=read(post("/api/service/tickets"),accountToken,
            Map.of("kind","REPORT","category","ABUSE","title","Service report",
                "content","An issue affecting the service."),201);
        long accountTicketId=accountReport.get("id").asLong();
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM service_ticket
            WHERE id=? AND requester_user_id=? AND kind='REPORT'
              AND group_id IS NULL AND target_type IS NULL AND target_id IS NULL
            """,Integer.class,accountTicketId,userId)).isEqualTo(1);

        JsonNode group=read(post("/api/groups"),accountToken,
            Map.of("name","Support test party","ownerNickname","Owner"),201);
        String memberToken=group.get("memberAccessToken").asText();
        long groupId=group.get("group").get("groupId").asLong();
        long memberId=group.get("member").get("memberId").asLong();
        JsonNode partyReport=read(post("/api/service/tickets"),memberToken,
            Map.of("kind","REPORT","category","ABUSE","title","Party report",
                "content","A party issue without a specific target.","groupId",groupId),201);
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM service_ticket
            WHERE id=? AND group_id=? AND target_type IS NULL AND target_id IS NULL
            """,Integer.class,partyReport.get("id").asLong(),groupId)).isEqualTo(1);

        JsonNode targeted=read(post("/api/service/tickets"),memberToken,
            Map.of("kind","REPORT","category","ABUSE","title","Member report",
                "content","Specific member behavior.","groupId",groupId,
                "targetType","MEMBER","targetId",memberId),201);
        assertThat(targeted.get("targetType").asText()).isEqualTo("MEMBER");
        read(post("/api/service/tickets"),memberToken,
            Map.of("kind","REPORT","category","ABUSE","title","Bad partial report",
                "content","Missing target ID.","groupId",groupId,"targetType","MEMBER"),400);
        read(post("/api/service/tickets"),memberToken,
            Map.of("kind","REPORT","category","ABUSE","title","Wrong party",
                "content","Wrong context.","groupId",groupId+1),403);
        read(post("/api/service/tickets"),accountToken,
            Map.of("kind","REPORT","category","ABUSE","title","Spoofed party",
                "content","Must not claim a party.","groupId",groupId),400);
        read(post("/api/service/tickets"),accountToken,
            Map.of("kind","INQUIRY","category","OTHER","title","Ordinary inquiry",
                "content","A normal support question."),201);

        JsonNode adminList=read(get("/api/service/admin/tickets"),adminToken,null,200);
        assertThat(adminList.toString()).contains("Service report","Party report","Member report");
        read(patch("/api/service/admin/tickets/"+accountTicketId),adminToken,
            Map.of("status","RESOLVED","response","The support team reviewed the report."),200);
        JsonNode accountDetail=read(get("/api/service/tickets/"+accountTicketId),accountToken,null,200);
        assertThat(accountDetail.get("status").asText()).isEqualTo("RESOLVED");
        assertThat(accountDetail.get("response").asText()).contains("reviewed");
    }

    @Test void administratorCannotRestrictSelfOrOtherAdminsAndNonAdminsCannotChangeRestrictions() throws Exception {
        JsonNode user=register("reporter_"+UUID.randomUUID().toString().replace("-","").substring(0,10));
        String userToken=user.get("accountAccessToken").asText();
        long target=user.get("user").get("userId").asLong();
        var restriction=Map.of("reason","SPAM","details","Repeated unwanted advertising messages.","days",1);
        read(post("/api/service/admin/members/900001/restrictions"),adminToken,restriction,403);
        read(post("/api/service/admin/members/"+target+"/restrictions"),userToken,restriction,403);
        JsonNode members=read(get("/api/service/admin/members?query="+target),adminToken,null,200);
        assertThat(members.size()).isEqualTo(1);
        read(post("/api/service/admin/members/"+target+"/restrictions"),adminToken,restriction,201);
        read(post("/api/service/admin/members/"+target+"/restrictions"),adminToken,restriction,409);
        read(get("/api/service/admin/appeals"),userToken,null,403);
        jdbc.update("UPDATE service_account_restriction SET ends_at=now()-interval '1 minute' WHERE user_id=?",target);
        read(get("/api/account/groups"),userToken,null,200);
        read(post("/api/service/admin/members/"+target+"/restrictions"),adminToken,restriction,201);
    }
}
