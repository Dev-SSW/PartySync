package github.partysync;

import github.partysync.account.*;
import github.partysync.group.*;
import github.partysync.support.TestDatabaseInitializer;
import java.util.*;
import java.util.concurrent.*;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.*;
import tools.jackson.databind.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"app.auth.rate-limit.ip-attempts=10000", "app.auth.rate-limit.login-attempts=10"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class PasswordChangeIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired GroupService groups;
    @MockitoSpyBean MemberSessionRepository children;
    @MockitoSpyBean github.partysync.support.ServiceDesk desk;
    private static final String OLD="Disposable-current-123", NEXT="Disposable-replacement-456";
    private record Login(long id,String loginId,String token,Cookie cookie) {
        @Override public String toString(){ return "Login[REDACTED]"; }
    }
    @AfterEach void cleanup(){ jdbc.execute("truncate groups, user_account cascade"); }
    @BeforeEach void prepare(){ jdbc.execute("truncate groups, user_account cascade"); }
    private Login register() throws Exception {
        String id="pc_"+UUID.randomUUID().toString().replace("-", "").substring(0,20);
        var r=mvc.perform(post("/api/auth/register").header("X-PartySync-Client","web").contentType("application/json")
            .content(json.writeValueAsString(Map.of("loginId",id,"password",OLD,"ageConfirmed",true,"termsAgreed",true)))).andExpect(status().isCreated()).andReturn();
        assertThat(r.getResponse().getHeader("Set-Cookie").contains("Max-Age")).isFalse();
        return loginResult(id,r);
    }
    private Login loginResult(String id,MvcResult r){
        var n=json.readTree(r.getResponse().getContentAsByteArray());
        String pair=r.getResponse().getHeader("Set-Cookie").split(";",2)[0];
        return new Login(n.at("/user/userId").asLong(),id,n.get("accountAccessToken").asText(),new Cookie("partysync_remember",pair.substring(pair.indexOf('=')+1)));
    }
    private ResultActions login(String id,String password) throws Exception {
        return mvc.perform(post("/api/auth/login").header("X-PartySync-Client","web").contentType("application/json")
            .content(json.writeValueAsString(Map.of("loginId",id,"password",password))));
    }
    private ResultActions change(String token,String current,String next) throws Exception {
        var req=patch("/api/account/password").header("X-PartySync-Client","web").contentType("application/json")
            .content(json.writeValueAsString(Map.of("currentPassword",current,"newPassword",next)));
        if(token!=null)req.header("Authorization","Bearer "+token);
        return mvc.perform(req);
    }
    private void accountStatus(String token,int expected) throws Exception {
        mvc.perform(get("/api/account/me").header("Authorization","Bearer "+token)).andExpect(status().is(expected));
    }
    private void memberStatus(String token,int expected) throws Exception {
        mvc.perform(get("/api/members/me").header("Authorization","Bearer "+token)).andExpect(status().is(expected));
    }
    private JsonNode join(Login a,String code,String nickname) throws Exception {
        return json.readTree(mvc.perform(post("/api/account/groups/join").header("Authorization","Bearer "+a.token)
            .contentType("application/json").content(json.writeValueAsString(Map.of("inviteCode",code,"nickname",nickname))))
            .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray());
    }
    private void refresh(Cookie cookie,int status) throws Exception {
        mvc.perform(post("/api/auth/refresh").header("X-PartySync-Client","web").cookie(cookie)).andExpect(status().is(status));
    }
    @Test void changesPasswordAndRevokesEveryDeviceIncludingRotatedRefreshTokens_preservesAllPartyData() throws Exception {
        var a=register();var b=loginResult(a.loginId,login(a.loginId,OLD).andExpect(status().isOk()).andReturn());var other=register();
        var party=groups.create(new GroupRequests.Create("Preserved", "Intro", "GuestOwner"));
        var party2=groups.create(new GroupRequests.Create("Second", null, "OtherGuest"));
        var first=join(a,party.inviteCode(),"Original nickname");var second=join(b,party2.inviteCode(),"Second nickname");
        long mid=first.at("/member/memberId").asLong(), gid=party.group().groupId();
        jdbc.update("insert into weekly_availability(group_member_id,day_of_week,start_minute,end_minute) values(?,'MONDAY',60,120)",mid);
        long category=jdbc.queryForObject("insert into game_category(group_id,name,created_at) values(?,'Saved',localtimestamp) returning id",Long.class,gid);
        long postId=jdbc.queryForObject("insert into post(group_id,game_category_id,author_id,title,created_at,updated_at) values(?,?,?,'Saved post',localtimestamp,localtimestamp) returning id",Long.class,gid,category,mid);
        jdbc.update("insert into post_comment(post_id,author_id,group_id,content,created_at,updated_at) values(?,?,?,'Saved comment',localtimestamp,localtimestamp)",postId,mid,gid);
        var rotated=mvc.perform(post("/api/auth/refresh").header("X-PartySync-Client","web").cookie(b.cookie)).andExpect(status().isOk()).andReturn();
        var latest=loginResult(b.loginId,rotated);
        change(a.token,OLD,NEXT).andExpect(status().isNoContent()).andExpect(header().string("Cache-Control","no-store"));
        accountStatus(a.token,401);accountStatus(b.token,401);accountStatus(latest.token,401);
        memberStatus(first.get("memberAccessToken").asText(),401);memberStatus(second.get("memberAccessToken").asText(),401);
        refresh(a.cookie,401);refresh(b.cookie,401);refresh(latest.cookie,401);
        login(a.loginId,OLD).andExpect(status().isUnauthorized());
        var fresh=loginResult(a.loginId,login(a.loginId,NEXT).andExpect(status().isOk()).andReturn());
        var resumed=join(fresh,party.inviteCode(),"Ignored nickname");
        assertThat(resumed.at("/member/memberId").asLong()==mid).isTrue();
        assertThat(resumed.at("/member/nickname").asText().equals("Original nickname")).isTrue();
        memberStatus(resumed.get("memberAccessToken").asText(),200);
        assertThat(jdbc.queryForObject("select count(*) from group_member where user_id=?",Long.class,a.id)).isEqualTo(2);
        for(String table:List.of("weekly_availability","post","post_comment"))assertThat(jdbc.queryForObject("select count(*) from "+table,Long.class)).isEqualTo(1);
        memberStatus(party.memberAccessToken(),200);memberStatus(party2.memberAccessToken(),200);accountStatus(other.token,200);refresh(other.cookie,200);
    }
    @Test void ordinaryAccountCanChangeToSixCharacters() throws Exception {
        var a=register();
        change(a.token,OLD,"12345").andExpect(status().isBadRequest());
        change(a.token,OLD,"123456").andExpect(status().isNoContent());
        accountStatus(a.token,401);
        login(a.loginId,"123456").andExpect(status().isOk());
    }
    @Test void administratorMustKeepTwelveCharacters() throws Exception {
        var a=register();
        doReturn(true).when(desk).reservedAdministrator(a.id);
        change(a.token,OLD,"123456").andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("INVALID_PASSWORD"));
        change(a.token,OLD,"12345678901").andExpect(status().isBadRequest());
        accountStatus(a.token,200);
        change(a.token,OLD,"123456789012").andExpect(status().isNoContent());
        login(a.loginId,"123456789012").andExpect(status().isOk());
    }
    @Test void wrongCurrentPasswordKeepsSessionsAndRefresh_andIsRateLimited() throws Exception {
        var a=register();
        for(int i=0;i<10;i++)change(a.token,NEXT,NEXT).andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("CURRENT_PASSWORD_INVALID"));
        change(a.token,OLD,NEXT).andExpect(status().isTooManyRequests());accountStatus(a.token,200);refresh(a.cookie,200);
    }
    @Test void passwordLimitsUnicodeControlsAndReuseAreCheckedOnServer() throws Exception {
        var a=register();
        for(String bad:List.of("short","가".repeat(25),"a".repeat(73)," ".repeat(12),"x".repeat(12)+'\0',"x".repeat(12)+'\n'))
            change(a.token,OLD,bad).andExpect(status().isBadRequest());
        change(a.token,OLD,OLD).andExpect(status().isBadRequest()).andExpect(jsonPath("code").value("PASSWORD_UNCHANGED"));
        accountStatus(a.token,200);
        change(a.token,OLD,"가".repeat(24)).andExpect(status().isNoContent());
        login(a.loginId,"가".repeat(24)).andExpect(status().isOk());
    }
    @Test void unauthenticatedAndGuestCannotChange_andClientCannotChooseAnotherAccount() throws Exception {
        var a=register();var b=register();var guest=groups.create(new GroupRequests.Create("Guest",null,"Owner"));
        change(null,OLD,NEXT).andExpect(status().isUnauthorized());change(guest.memberAccessToken(),OLD,NEXT).andExpect(status().isForbidden());
        mvc.perform(patch("/api/account/password").header("X-PartySync-Client","web").header("Authorization","Bearer "+a.token)
            .contentType("application/json").content(json.writeValueAsString(Map.of("currentPassword",OLD,"newPassword",NEXT,"userId",b.id))))
            .andExpect(status().isNoContent());
        login(b.loginId,OLD).andExpect(status().isOk());accountStatus(b.token,200);
    }
    @Test void revocationFailureRollsBackPasswordAndAllSessions() throws Exception {
        var a=register();var party=groups.create(new GroupRequests.Create("Rollback",null,"Owner"));var member=join(a,party.inviteCode(),"Linked");
        doThrow(new org.springframework.dao.DataAccessResourceFailureException("Simulated revocation failure")).when(children).revokeAccount(eq(a.id),any());
        change(a.token,OLD,NEXT).andExpect(status().isInternalServerError());
        accountStatus(a.token,200);memberStatus(member.get("memberAccessToken").asText(),200);refresh(a.cookie,200);
        login(a.loginId,OLD).andExpect(status().isOk());login(a.loginId,NEXT).andExpect(status().isUnauthorized());
    }
    @Test void invitationPreviewShowsOnlyPartyName_andRejectsMissingInvitation() throws Exception {
        var party=groups.create(new GroupRequests.Create("Invited party",null,"Private owner"));
        mvc.perform(post("/api/groups/invite/preview").contentType("application/json").content(json.writeValueAsString(Map.of("inviteCode",party.inviteCode()))))
            .andExpect(status().isOk()).andExpect(jsonPath("name").value("Invited party"))
            .andExpect(jsonPath("memberAccessToken").doesNotExist()).andExpect(jsonPath("members").doesNotExist());
        mvc.perform(post("/api/groups/invite/preview").contentType("application/json").content(json.writeValueAsString(Map.of("inviteCode","missing"))))
            .andExpect(status().isNotFound());
    }
    @Test void concurrentPasswordChangesHaveOneWinner() throws Exception {
        var a=register();var b=loginResult(a.loginId,login(a.loginId,OLD).andReturn());var barrier=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)){
            var one=pool.submit(()->{barrier.await();return change(a.token,OLD,NEXT).andReturn().getResponse().getStatus();});
            var two=pool.submit(()->{barrier.await();return change(b.token,OLD,"Another-replacement-789").andReturn().getResponse().getStatus();});
            assertThat(List.of(one.get(20,TimeUnit.SECONDS),two.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(204,401);
        }
    }
}
