package github.partysync;

import github.partysync.support.TestDatabaseInitializer;
import github.partysync.support.ServiceDataRetention;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"PARTYSYNC_ADMIN_USER_IDS=900001",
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
    private static final String PASSWORD="Moderation-secure-2026!";
    private String adminToken;

    @BeforeEach void setup() throws Exception {
        jdbc.update("""
            INSERT INTO user_account(id,login_id,password_hash,created_at,updated_at)
            VALUES(900001,'moderation_admin',?,localtimestamp,localtimestamp)
            """,encoder.encode(PASSWORD));
        adminToken=read(post("/api/auth/login"),null,Map.of("loginId","moderation_admin","password",PASSWORD),200)
            .get("accountAccessToken").asText();
    }
    @AfterEach void cleanup(){
        jdbc.execute("TRUNCATE TABLE groups,user_account RESTART IDENTITY CASCADE");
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
