package github.partysync.discord;

import github.partysync.group.*;
import github.partysync.support.TestDatabaseInitializer;
import github.partysync.recruitment.RecruitmentService;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.ObjectMapper;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"app.push.dispatch-enabled=false","app.discord.dispatch-enabled=false",
    "app.discord.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class DiscordIntegrationTest {
    // Synthetic fixture strings only; no requests to Discord.
    static final String URL="https://discord.com/api/webhooks/123456789012345678/fake_fixture_token_0123456789";
    static final String URL2="https://discord.com/api/webhooks/223456789012345678/other_fixture_token_0123456789";
    static final String MESSAGE="987654321098765432";
    @Autowired MockMvc mvc;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    @Autowired DiscordDispatcher dispatcher;
    @Autowired RecruitmentService recruitments;
    @MockitoBean DiscordTransport transport;
    long group,ownerId,memberId;
    String owner,member,outsider;
    String root;
    @BeforeEach void setup(){
        var created=groups.create(new GroupRequests.Create("Discord test",null,"Owner"));
        group=created.group().groupId();owner=created.memberAccessToken();ownerId=created.member().memberId();
        var joined=groups.join(new GroupRequests.Join(created.inviteCode(),"PrivateNickname"));
        member=joined.memberAccessToken();memberId=joined.member().memberId();
        outsider=groups.create(new GroupRequests.Create("Other",null,"Outside")).memberAccessToken();
        root="/api/groups/"+group;
    }
    @AfterEach void clear(){db.execute("truncate groups restart identity cascade");db.execute("truncate user_account restart identity cascade");}
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder r,String token){return r.header("Authorization","Bearer "+token);}
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder r,Object data)throws Exception{
        return r.contentType("application/json").content(json.writeValueAsString(data));
    }
    void connect(String url,boolean planned,boolean instant)throws Exception{
        mvc.perform(body(auth(put(root+"/discord"),owner),Map.of("webhookUrl",url,"plannedEnabled",planned,"instantEnabled",instant)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.connected").value(true))
            .andExpect(jsonPath("$.webhookUrl").doesNotExist());
    }
    long create()throws Exception{
        var start=OffsetDateTime.now(ZoneOffset.UTC).plusDays(2);
        var result=mvc.perform(body(auth(post(root+"/recruitments"),owner).header("Idempotency-Key",UUID.randomUUID().toString()),
            Map.of("title","Meeting","description","Private description","startsAt",start.toString(),"responseDeadline",start.minusHours(2).toString(),"capacity",2)))
            .andExpect(status().isCreated()).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
    }
    void vote(long id,String token,String response)throws Exception{
        mvc.perform(body(auth(put(root+"/recruitments/"+id+"/my-response"),token),Map.of("response",response))).andExpect(status().isOk());
    }
    String state(long id){return db.queryForObject("SELECT state FROM discord_delivery WHERE group_id=? AND source_id=?",String.class,group,id);}
    long rows(){return db.queryForObject("SELECT count(*) FROM discord_delivery WHERE group_id=?",Long.class,group);}
    void due(){db.update("UPDATE discord_delivery SET due_at=now()-interval '1 second'");db.update("UPDATE discord_connection SET blocked_until=now()-interval '1 second'");}
    @Test void ownerOnlyEncryptedAndNoBackfill()throws Exception{
        long old=create();
        mvc.perform(auth(get(root+"/discord"),member)).andExpect(status().isForbidden());
        mvc.perform(auth(get(root+"/discord"),outsider)).andExpect(status().isForbidden());
        mvc.perform(body(auth(put(root+"/discord"),member),Map.of("webhookUrl",URL,"plannedEnabled",true,"instantEnabled",true))).andExpect(status().isForbidden());
        mvc.perform(body(auth(put(root+"/discord"),owner),Map.of("webhookUrl","https://discord.com.evil.example/api/webhooks/123/abc","plannedEnabled",true,"instantEnabled",true))).andExpect(status().isBadRequest());
        connect(URL,true,true);
        var response=mvc.perform(auth(get(root+"/discord"),owner)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContain("fake_fixture_token","encrypted_url",URL);
        assertThat(db.queryForObject("SELECT encode(encrypted_url,'hex') FROM discord_connection WHERE group_id=?",String.class,group))
            .doesNotContain(HexFormat.of().formatHex(URL.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        vote(old,member,"PARTICIPATING");assertThat(rows()).isZero();
        long id=create();assertThat(rows()).isEqualTo(1);
        connect(URL2,true,true);assertThat(rows()).isZero();
        vote(id,member,"PARTICIPATING");assertThat(rows()).isZero();
        mvc.perform(auth(delete(root+"/discord"),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();verifyNoInteractions(transport);
    }
    @Test void coalescesLatestPublishesOnceThenPatchesAndCloses()throws Exception{
        connect(URL,true,true);
        long id=create();
        vote(id,member,"PARTICIPATING");vote(id,owner,"PARTICIPATING");
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();assertThat(state(id)).isEqualTo("IDLE");
        verify(transport,times(1)).send(eq(URL),isNull(),argThat(payload->payload.toString().contains("2 / 2명") && payload.toString().contains("🟢 정원 충족")
            &&!payload.toString().contains("PrivateNickname")&&!payload.toString().contains("Private description")));
        db.update("UPDATE recruitment SET final_participating_count=2 WHERE id=?",id);
        vote(id,member,"DECLINED");dispatcher.dispatch();
        vote(id,member,"PARTICIPATING");dispatcher.dispatch();
        vote(id,member,"UNDECIDED");dispatcher.dispatch();
        verify(transport,times(2)).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("1 / 2명")));
        db.update("UPDATE recruitment SET final_participating_count=NULL WHERE id=?",id);
        mvc.perform(auth(post(root+"/recruitments/"+id+"/close"),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();verify(transport).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("value=🔴 수동 마감") && payload.toString().contains("color=15548997")));
        mvc.perform(auth(delete(root+"/recruitments/"+id),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();verify(transport).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("삭제됨")));
        verify(transport,times(1)).send(eq(URL),isNull(),anyMap());
    }
    @Test void manuallyClosedFullMeetingUsesGreenCapacityStatus() throws Exception {
        connect(URL,true,true);
        long id=create();
        vote(id,member,"PARTICIPATING");
        vote(id,owner,"PARTICIPATING");
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();
        mvc.perform(auth(post(root+"/recruitments/"+id+"/close"),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();
        verify(transport).send(eq(URL),eq(MESSAGE),argThat(payload->payload.get("color").equals(0x23A559)
            && payload.toString().contains("🟢 정원 충족 · 투표 마감")));
    }

    @Test void rateLimitedRetryAndAmbiguousFirstSendNeverRecreated()throws Exception{
        connect(URL,true,true);long id=create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(429,null,60,false))
            .thenReturn(new DiscordTransport.Result(0,null,0,false));
        dispatcher.dispatch();assertThat(state(id)).isEqualTo("PENDING");
        assertThat(db.queryForObject("SELECT due_at>now()+interval '50 seconds' FROM discord_delivery WHERE source_id=?",Boolean.class,id)).isTrue();
        dispatcher.dispatch();verify(transport,times(1)).send(eq(URL),isNull(),anyMap());
        due();dispatcher.dispatch();assertThat(state(id)).isEqualTo("AMBIGUOUS");
        vote(id,member,"PARTICIPATING");due();dispatcher.dispatch();
        verify(transport,times(2)).send(eq(URL),isNull(),anyMap());
    }
    @Test void excessiveRateLimitTerminatesJobButConnectionRecovers() throws Exception {
        connect(URL,true,true);long id=create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(429,null,86401,true));
        dispatcher.dispatch();
        assertThat(state(id)).isEqualTo("FAILED");
        assertThat(db.queryForObject("SELECT bool_and(blocked_until>now() AND blocked_until<=now()+interval '24 hours') FROM discord_connection",Boolean.class)).isTrue();
        long next=create();
        dispatcher.dispatch();assertThat(state(next)).isEqualTo("PENDING");
        due();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();assertThat(state(next)).isEqualTo("IDLE");
        assertThat(state(id)).isEqualTo("FAILED");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
    void aNewVersionReactivatesOnlyAnExhaustedTransientPatch(boolean delete) throws Exception {
        connect(URL,true,true);
        long id = create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(503,null,0,false));
        dispatcher.dispatch();
        vote(id,member,"PARTICIPATING");
        for (int attempt = 0; attempt < 5; attempt++) { due(); dispatcher.dispatch(); }
        assertThat(state(id)).isEqualTo("FAILED");
        due();dispatcher.dispatch();
        verify(transport,times(5)).send(eq(URL),eq(MESSAGE),anyMap());

        if (delete) mvc.perform(auth(delete(root+"/recruitments/"+id),owner)).andExpect(status().isNoContent());
        else vote(id,member,"DECLINED");
        assertThat(state(id)).isEqualTo("PENDING");
        assertThat(db.queryForObject("select attempts from discord_delivery where source_id=?", Integer.class, id)).isZero();
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();
        assertThat(state(id)).isEqualTo("IDLE");
        assertThat(db.queryForObject("select desired_version=sent_version from discord_delivery where source_id=?", Boolean.class, id)).isTrue();
        verify(transport,times(1)).send(eq(URL),isNull(),anyMap());
        verify(transport,times(6)).send(eq(URL),eq(MESSAGE),anyMap());
    }
    @Test void deletionOrRestartDoesNotDuplicateAndTestIsOwnerOnly()throws Exception{
        connect(URL,true,true);long id=create();
        db.update("UPDATE discord_delivery SET state='LEASED',lease_token=gen_random_uuid(),lease_until=now()-interval '1 second' WHERE source_id=?",id);
        dispatcher.dispatch();assertThat(state(id)).isEqualTo("AMBIGUOUS");verifyNoInteractions(transport);
        mvc.perform(auth(post(root+"/discord/test"),member)).andExpect(status().isForbidden());
        mvc.perform(auth(post(root+"/discord/test"),owner)).andExpect(status().isOk()).andExpect(jsonPath("$.testStatus").value("PENDING"));
        mvc.perform(auth(post(root+"/discord/test"),owner)).andExpect(status().isTooManyRequests());
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();mvc.perform(auth(get(root+"/discord"),owner)).andExpect(jsonPath("$.testStatus").value("IDLE"));
        verify(transport).send(eq(URL),isNull(),argThat(payload->payload.toString().contains("연결 테스트")));
    }
    @Test void instantCreationCancellationAndMemberRemovalUpdateSameMessage()throws Exception{
        var time=ZonedDateTime.now(ZoneId.of("Asia/Seoul"));
        Assumptions.assumeTrue(time.toLocalDate().equals(time.plusMinutes(16).toLocalDate()));
        connect(URL,false,true);
        var created=mvc.perform(body(auth(post(root+"/recruitments/instant"),owner).header("Idempotency-Key",UUID.randomUUID().toString()),
            Map.of("title","Instant","description","","capacity",2,"durationMinutes",15))).andExpect(status().isCreated()).andReturn();
        long id=json.readTree(created.getResponse().getContentAsByteArray()).get("recruitmentId").asLong();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();
        verify(transport).send(eq(URL),isNull(),argThat(payload->payload.toString().contains("1 / 2명")&&!payload.toString().contains("모임 예정")));
        vote(id,member,"PARTICIPATING");dispatcher.dispatch();
        mvc.perform(auth(delete(root+"/members/"+memberId),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();verify(transport).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("1 / 2명")));
        mvc.perform(auth(post(root+"/recruitments/"+id+"/close"),owner)).andExpect(status().isNoContent());
        dispatcher.dispatch();verify(transport).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("모집 중단")));
        assertThat(state(id)).isEqualTo("IDLE");
    }
    @Test void ownerTransferKeepsSettingsAndRevokesPreviousOwnerAccess()throws Exception{
        connect(URL,true,false);
        mvc.perform(body(auth(patch(root+"/owner"),owner),Map.of("nextOwnerId",memberId))).andExpect(status().isNoContent());
        mvc.perform(auth(get(root+"/discord"),owner)).andExpect(status().isForbidden());
        mvc.perform(auth(get(root+"/discord"),member)).andExpect(status().isOk())
            .andExpect(jsonPath("$.connected").value(true)).andExpect(jsonPath("$.instantEnabled").value(false));
    }
    @Test void newerVoteDuringInitialPostIsPatchedWithoutAnotherPost()throws Exception {
        connect(URL,true,true);long id=create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenAnswer(invocation->{
            vote(id,member,"PARTICIPATING");
            return new DiscordTransport.Result(200,MESSAGE,0,false);
        });
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();
        verify(transport,times(1)).send(eq(URL),isNull(),argThat(payload->payload.toString().contains("0 / 2명")));
        verify(transport,times(1)).send(eq(URL),eq(MESSAGE),argThat(payload->payload.toString().contains("1 / 2명")));
        assertThat(state(id)).isEqualTo("IDLE");
    }
    @Test void reconnectDuringInitialPostCannotRestoreOldMapping()throws Exception {
        connect(URL,true,true);long id=create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenAnswer(invocation->{
            connect(URL2,true,true);
            return new DiscordTransport.Result(200,MESSAGE,0,false);
        });
        dispatcher.dispatch();assertThat(rows()).isZero();
        vote(id,member,"PARTICIPATING");dispatcher.dispatch();assertThat(rows()).isZero();
        verify(transport,times(1)).send(eq(URL),isNull(),anyMap());verifyNoMoreInteractions(transport);
    }
    @Test void replacedConnectionIgnoresLateGlobalCooldownAndCannotRetryOldWebhook() throws Exception {
        connect(URL,true,true); create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenAnswer(invocation->{
            connect(URL2,true,true);
            create();
            return new DiscordTransport.Result(429,null,600,true);
        });
        when(transport.send(eq(URL2),isNull(),anyMap()))
            .thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        dispatcher.dispatch();
        assertThat(db.queryForObject("SELECT blocked_until<=now() FROM discord_connection",
            Boolean.class)).isTrue();
        verify(transport,times(1)).send(eq(URL),isNull(),anyMap());
        verify(transport,times(1)).send(eq(URL2),isNull(),anyMap());
    }
    @Test void malformedDeliveryCannotBecomeAnUnrecoverableLease() throws Exception {
        connect(URL,true,true); long id=create();
        for(String action : java.util.List.of("state='LEASED'", "sent_version=desired_version+1", "attempts=-1")) {
            assertThatThrownBy(()->db.update("UPDATE discord_delivery SET "+action+" WHERE source_id=?",id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThat(state(id)).isEqualTo("PENDING");
    }
    @Test void deletedDiscordMessageIsTerminalAndToggleDoesNotBackfill()throws Exception{
        connect(URL,true,false);long id=create();
        when(transport.send(eq(URL),isNull(),anyMap())).thenReturn(new DiscordTransport.Result(200,MESSAGE,0,false));
        when(transport.send(eq(URL),eq(MESSAGE),anyMap())).thenReturn(new DiscordTransport.Result(404,null,0,false));
        dispatcher.dispatch();vote(id,member,"PARTICIPATING");dispatcher.dispatch();assertThat(state(id)).isEqualTo("FAILED");
        vote(id,member,"DECLINED");dispatcher.dispatch();
        verify(transport,times(1)).send(eq(URL),isNull(),anyMap());verify(transport,times(1)).send(eq(URL),eq(MESSAGE),anyMap());
        mvc.perform(body(auth(put(root+"/discord"),owner),Map.of("plannedEnabled",false,"instantEnabled",false))).andExpect(status().isOk());
        assertThat(rows()).isZero();create();assertThat(rows()).isZero();
        mvc.perform(body(auth(put(root+"/discord"),owner),Map.of("plannedEnabled",true,"instantEnabled",false))).andExpect(status().isOk());
        vote(id,member,"PARTICIPATING");assertThat(rows()).isZero();
    }
}
