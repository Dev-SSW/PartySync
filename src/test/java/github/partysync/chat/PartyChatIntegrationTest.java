package github.partysync.chat;

import github.partysync.group.*;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.concurrent.*;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.*;

import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties="app.push.dispatch-enabled=false")
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
@ActiveProfiles("test")
@ContextConfiguration(initializers=TestDatabaseInitializer.class)
class PartyChatIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate db;
    @Autowired PartyChatService chats;
    @Autowired PlatformTransactionManager transactionManager;

    record Access(long groupId,long memberId,String token) {}
    Access owner,first,foreign;
    private MemberPrincipal firstPrincipal;
    String path(Access a) { return "/api/groups/"+a.groupId+"/chat"; }
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request,Access a) {
        return request.header("Authorization","Bearer "+a.token);
    }
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request,Object value) throws Exception {
        return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(value));
    }
    JsonNode node(byte[] bytes) throws Exception { return json.readTree(bytes); }
    long send(Access actor,String content,UUID id) throws Exception {
        var result=mvc.perform(body(auth(post(path(actor)+"/messages"),actor),
            Map.of("content",content,"clientMessageId",id.toString())))
            .andExpect(status().isCreated()).andReturn();
        return node(result.getResponse().getContentAsByteArray()).get("messageId").asLong();
    }
    @BeforeEach void prepare() {
        var g=groups.create(new GroupRequests.Create("Chat Party",null,"Host"));
        owner=new Access(g.group().groupId(),g.member().memberId(),g.memberAccessToken());
        var join=groups.join(new GroupRequests.Join(g.inviteCode(),"Guest"));
        first=new Access(owner.groupId,join.member().memberId(),join.memberAccessToken());
        firstPrincipal=new MemberPrincipal(first.memberId,first.groupId,"Guest",GroupRole.MEMBER);
        var out=groups.create(new GroupRequests.Create("Other Party",null,"Other"));
        foreign=new Access(out.group().groupId(),out.member().memberId(),out.memberAccessToken());
    }
    @AfterEach void clean() {
        db.execute("truncate groups restart identity cascade");
        db.execute("truncate user_account restart identity cascade");
    }

    @Test void sendingIsRetrySafeAndRejectsDifferentBodyOrEmptyOversize() throws Exception {
        UUID id=UUID.randomUUID();
        long messageId=send(first,"  첫 메시지  ",id);
        assertThat(send(first,"첫 메시지",id)).isEqualTo(messageId);
        mvc.perform(auth(get(path(owner)+"/messages"),owner))
           .andExpect(status().isOk()).andExpect(jsonPath("$.content[0].content").value("첫 메시지"));
        assertThat(db.queryForObject("select count(*) from party_chat_message",Integer.class)).isEqualTo(1);
        mvc.perform(body(auth(post(path(first)+"/messages"),first),
                Map.of("content","different","clientMessageId",id.toString())))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("CHAT_IDEMPOTENCY_CONFLICT"));
        for(String content:List.of("   ","x".repeat(501))) {
            mvc.perform(body(auth(post(path(first)+"/messages"),first),
                    Map.of("content",content,"clientMessageId",UUID.randomUUID().toString())))
                .andExpect(status().isBadRequest());
        }
        assertThat(db.queryForObject("select count(*) from party_chat_message",Integer.class)).isEqualTo(1);
    }

    @Test void messageStateExcludesExpiredMessagesAndRefreshesDepartedAuthorNames() throws Exception {
        long expired=send(owner,"Expired",UUID.randomUUID());
        long retained=send(first,"Retained",UUID.randomUUID());
        long outside=send(foreign,"Outside",UUID.randomUUID());
        db.update("update party_chat_message set created_at=now()-interval '7 months' where id=?",expired);
        groups.leave(first.groupId,firstPrincipal);
        var request=Map.of("messageIds",List.of(expired,retained,outside));
        mvc.perform(body(auth(post(path(owner)+"/messages/state"),owner),request))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
            .andExpect(jsonPath("$[0].messageId").value(retained))
            .andExpect(jsonPath("$[0].authorNickname").value("탈퇴한 사용자"));
        mvc.perform(body(auth(post(path(owner)+"/messages/state"),foreign),request))
            .andExpect(status().isForbidden());
    }

    @Test void latestFiftyAndBidirectionalCursorReturnSortedNonoverlappingPages() throws Exception {
        for(int i=0;i<54;i++)
            chats.send(first.groupId,firstPrincipal,
                new PartyChatService.Send("Message "+i,UUID.randomUUID()));
        var newest=node(mvc.perform(auth(get(path(owner)+"/messages"),owner))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(newest.get("content").size()).isEqualTo(50);
        assertThat(newest.get("hasMore").asBoolean()).isTrue();
        long oldest=newest.get("nextCursor").asLong();
        var earlier=node(mvc.perform(auth(get(path(owner)+"/messages?before="+oldest),owner))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(earlier.get("content").size()).isEqualTo(4);
        assertThat(earlier.get("hasMore").asBoolean()).isFalse();
        long last=newest.get("content").get(49).get("messageId").asLong();
        long extra=send(first,"New",UUID.randomUUID());
        var delta=node(mvc.perform(auth(get(path(owner)+"/messages?after="+last),owner))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(delta.get("content").size()).isEqualTo(1);
        assertThat(delta.get("content").get(0).get("messageId").asLong()).isEqualTo(extra);
        mvc.perform(auth(get(path(owner)+"/messages?size=51"),owner))
            .andExpect(status().isBadRequest());
        mvc.perform(auth(get(path(owner)+"/messages?before="+oldest+"&after="+last),owner))
            .andExpect(status().isBadRequest());
    }

    @Test void concurrentSendTransactionsCommitInIdOrderForDeltaCursor() throws Exception {
        var firstStored=new CountDownLatch(1);
        var releaseFirst=new CountDownLatch(1);
        var secondStarted=new CountDownLatch(1);
        var threads=Executors.newFixedThreadPool(2);
        try {
            Future<Long> one=threads.submit(()->new TransactionTemplate(transactionManager).execute(tx->{
                long firstId=chats.send(first.groupId,firstPrincipal,
                    new PartyChatService.Send("First",UUID.randomUUID())).messageId();
                firstStored.countDown();
                try {
                    if(!releaseFirst.await(15,TimeUnit.SECONDS))
                        throw new IllegalStateException("Timed out while holding chat transaction");
                } catch(InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(e);
                }
                return firstId;
            }));
            assertThat(firstStored.await(15,TimeUnit.SECONDS)).isTrue();
            var ownerPrincipal=new MemberPrincipal(owner.memberId,owner.groupId,"Host",GroupRole.OWNER);
            Future<Long> two=threads.submit(()->{
                secondStarted.countDown();
                return chats.send(owner.groupId,ownerPrincipal,
                    new PartyChatService.Send("Second",UUID.randomUUID())).messageId();
            });
            assertThat(secondStarted.await(5,TimeUnit.SECONDS)).isTrue();
            // No second committed message may leap past an uncommitted earlier ID.
            Thread.sleep(200);
            assertThat(two.isDone()).isFalse();
            releaseFirst.countDown();
            long firstId=one.get(15,TimeUnit.SECONDS);
            long secondId=two.get(15,TimeUnit.SECONDS);
            assertThat(secondId).isGreaterThan(firstId);
            assertThat(chats.list(owner.groupId,ownerPrincipal, null,firstId,50).content())
                .extracting(PartyChatService.Message::messageId).containsExactly(secondId);
        } finally {
            releaseFirst.countDown();
            threads.shutdownNow();
        }
    }

    @Test void unreadCountAndReadCursorArePrivateMonotonicAndExcludeOwnMessages() throws Exception {
        long a=send(first,"One",UUID.randomUUID());
        long b=send(first,"Two",UUID.randomUUID());
        mvc.perform(auth(get(path(owner)+"/unread-count"),owner))
            .andExpect(status().isOk()).andExpect(jsonPath("$.count").value(2));
        mvc.perform(body(auth(put(path(owner)+"/read"),owner),Map.of("messageId",a)))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(path(owner)+"/unread-count"),owner))
            .andExpect(jsonPath("$.count").value(1));
        mvc.perform(body(auth(put(path(owner)+"/read"),owner),Map.of("messageId",b)))
            .andExpect(status().isNoContent());
        mvc.perform(body(auth(put(path(owner)+"/read"),owner),Map.of("messageId",a)))
            .andExpect(status().isNoContent());
        mvc.perform(auth(get(path(owner)+"/unread-count"),owner))
            .andExpect(jsonPath("$.count").value(0));
        mvc.perform(body(auth(put(path(owner)+"/read"),owner),Map.of("messageId",9876543)))
            .andExpect(status().isNotFound());
        send(owner,"Own",UUID.randomUUID());
        mvc.perform(auth(get(path(owner)+"/unread-count"),owner))
            .andExpect(jsonPath("$.count").value(0));
    }

    @Test void onlyActivePartyMembersCanAccessMessagesAndReadCursors() throws Exception {
        long id=send(owner,"private",UUID.randomUUID());
        mvc.perform(auth(get(path(owner)+"/messages"),foreign)).andExpect(status().isForbidden());
        mvc.perform(auth(get(path(foreign)+"/messages"),foreign)).andExpect(jsonPath("$.content").isEmpty());
        mvc.perform(body(auth(put(path(foreign)+"/read"),foreign),Map.of("messageId",id)))
            .andExpect(status().isNotFound());
        mvc.perform(body(auth(post(path(owner)+"/messages"),foreign),
                Map.of("content","cross group","clientMessageId",UUID.randomUUID().toString())))
            .andExpect(status().isForbidden());
        mvc.perform(get(path(owner)+"/messages")).andExpect(status().isUnauthorized());
        groups.removeMember(owner.groupId,first.memberId,
            new MemberPrincipal(owner.memberId,owner.groupId,"Host",GroupRole.OWNER));
        mvc.perform(auth(get(path(owner)+"/messages"),owner))
            .andExpect(jsonPath("$.content[0].authorNickname").value("Host"));
        mvc.perform(auth(get(path(owner)+"/messages"),first)).andExpect(status().isUnauthorized());
    }

    @Test void newlyJoinedMemberDoesNotSeeOldMessagesAsUnread() throws Exception {
        send(first,"Before join",UUID.randomUUID());
        // The new membership's cursor starts after all existing chat message IDs.
        // Create messages before joining a second member in the original group.
        var added=groups.join(new GroupRequests.Join(
            db.queryForObject("select invite_code from groups where id=?",String.class,owner.groupId),
            "Later"));
        Access later=new Access(owner.groupId,added.member().memberId(),added.memberAccessToken());
        mvc.perform(auth(get(path(later)+"/unread-count"),later))
            .andExpect(jsonPath("$.count").value(0));
        send(owner,"After join",UUID.randomUUID());
        mvc.perform(auth(get(path(later)+"/unread-count"),later))
            .andExpect(jsonPath("$.count").value(1));
    }

    @Test void expiredMessagesDisappearImmediatelyAndPurgeRemovesOnlyOldRows() throws Exception {
        long old=send(first,"Old",UUID.randomUUID());
        long fresh=send(first,"New",UUID.randomUUID());
        db.update("update party_chat_message set created_at=now()-interval '7 months' where id=?",old);
        mvc.perform(auth(get(path(owner)+"/messages"),owner))
            .andExpect(jsonPath("$.content.length()").value(1))
            .andExpect(jsonPath("$.content[0].messageId").value(fresh));
        mvc.perform(auth(get(path(owner)+"/unread-count"),owner))
            .andExpect(jsonPath("$.count").value(1));
        assertThat(chats.purgeExpired()).isEqualTo(1);
        assertThat(chats.purgeExpired()).isZero();
        assertThat(db.queryForObject("select count(*) from party_chat_message",Integer.class)).isEqualTo(1);
    }
}
