package github.partysync;

import java.util.*;
import javax.sql.DataSource;
import github.partysync.group.*;
import github.partysync.post.*;
import github.partysync.support.TestDatabaseInitializer;
import org.flywaydb.core.Flyway;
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
class BoardEnhancementIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired GroupService groups;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @MockitoSpyBean PostCommentRepository comments;
    @MockitoSpyBean PostRepository posts;
    List<Long> created=new ArrayList<>();
    Access owner, author, other, foreign;
    long category, postId;
    @BeforeEach void setup() throws Exception {
        var group=groups.create(new GroupRequests.Create("Board 3A",null,"Owner"));
        owner=access(group); created.add(owner.groupId);
        var joined=groups.join(new GroupRequests.Join(group.inviteCode(),"Author"));
        author=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        joined=groups.join(new GroupRequests.Join(group.inviteCode(),"Other"));
        other=new Access(owner.groupId,joined.member().memberId(),joined.memberAccessToken());
        var outside=groups.create(new GroupRequests.Create("Other group",null,"Foreign"));
        foreign=access(outside); created.add(foreign.groupId);
        category=node(mvc.perform(body(auth(post(base(owner)+"/categories"),owner),Map.of("name","Guide"))).andExpect(status().isCreated()).andReturn()).get("categoryId").asLong();
        postId=createPost(author,category,"Original","Plain **literal** <script>alert(1)</script>","PLAIN");
    }
    @AfterEach void cleanup() {
        for(long id:created) {
            jdbc.update("delete from post where group_id=?",id);
            jdbc.update("delete from game_category where group_id=?",id);
            jdbc.update("delete from group_member where group_id=?",id);
            jdbc.update("delete from groups where id=?",id);
        }
    }
    @Test void commentsCrudUsesAuthenticatedAuthorAndBoundedCursor() throws Exception {
        long first=comment(author,"First"),second=comment(other,"Second");
        mvc.perform(auth(get(commentPath()+"?size=1"),author)).andExpect(status().isOk()).andExpect(jsonPath("$.content[0].commentId").value(first)).andExpect(jsonPath("$.content[0].authorId").value(author.memberId)).andExpect(jsonPath("$.content[0].createdAt").isNotEmpty()).andExpect(jsonPath("$.hasNext").value(true));
        mvc.perform(auth(get(commentPath()+"?size=1&after="+first),author)).andExpect(jsonPath("$.content[0].commentId").value(second)).andExpect(jsonPath("$.hasNext").value(false));
        mvc.perform(auth(delete(commentPath()+"/"+first),author)).andExpect(status().isNoContent());
        mvc.perform(auth(delete(commentPath()+"/"+second),owner)).andExpect(status().isNoContent());
        mvc.perform(auth(get(commentPath()),owner)).andExpect(jsonPath("$.totalElements").value(0));
    }
    @Test void repliesAreSingleLevelAndNotifyParentAuthor() throws Exception {
        long parent=comment(other,"Parent");
        long reply=node(mvc.perform(body(auth(post(commentPath()),author),Map.of("content","Reply","parentCommentId",parent)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.parentCommentId").value(parent)).andReturn()).get("commentId").asLong();
        assertThat(jdbc.queryForObject("select recipient_id from in_app_notification where comment_id=?",Long.class,reply)).isEqualTo(other.memberId);
        mvc.perform(body(auth(post(commentPath()),owner),Map.of("content","Nested","parentCommentId",reply))).andExpect(status().isBadRequest());
        long another=createPost(author,category,"Other","Body","PLAIN");
        mvc.perform(body(auth(post(base(owner)+"/posts/"+another+"/comments"),owner),Map.of("content","Wrong post","parentCommentId",parent))).andExpect(status().isNotFound());
        mvc.perform(auth(delete(commentPath()+"/"+parent),other)).andExpect(status().isNoContent());
        mvc.perform(auth(get(commentPath()),owner)).andExpect(jsonPath("$.content[0].deleted").value(true))
            .andExpect(jsonPath("$.content[0].content").value("삭제된 댓글입니다."))
            .andExpect(jsonPath("$.content[1].parentCommentId").value(parent));
        mvc.perform(body(auth(post(commentPath()),owner),Map.of("content","Deleted parent","parentCommentId",parent))).andExpect(status().isBadRequest());
        mvc.perform(auth(delete(commentPath()+"/"+reply),author)).andExpect(status().isNoContent());
    }
    @Test void cannotSpoofCommentAuthor() throws Exception {
        mvc.perform(body(auth(post(commentPath()),author),Map.of("content","Own","authorId",owner.memberId))).andExpect(status().isCreated()).andExpect(jsonPath("$.authorId").value(author.memberId));
    }
    @Test void commentPermissionsAndGroupBoundaries() throws Exception {
        long id=comment(author,"Kept");
        mvc.perform(auth(delete(commentPath()+"/"+id),other)).andExpect(status().isForbidden());
        for(var method:List.of(get(commentPath()),post(commentPath()).contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"Denied\"}"),delete(commentPath()+"/"+id))) mvc.perform(auth(method,foreign)).andExpect(status().isForbidden());
        mvc.perform(auth(get(base(foreign)+"/posts/"+postId+"/comments"),foreign)).andExpect(status().isNotFound());
        mvc.perform(auth(delete(base(foreign)+"/posts/"+postId+"/comments/"+id),foreign)).andExpect(status().isNotFound());
    }
    @Test void commentIdCannotBeUsedUnderAnotherPost() throws Exception {
        long id=comment(author,"Kept"),another=createPost(author,category,"Other","Body","PLAIN");
        mvc.perform(auth(delete(base(owner)+"/posts/"+another+"/comments/"+id),owner)).andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("select count(*) from post_comment where id=?",Long.class,id)).isEqualTo(1);
    }
    @Test void unauthenticatedCommentsAndPinAreBlocked() throws Exception {
        mvc.perform(get(commentPath())).andExpect(status().isUnauthorized());
        mvc.perform(post(commentPath()).contentType(MediaType.APPLICATION_JSON).content("{\"content\":\"No\"}")).andExpect(status().isUnauthorized());
        mvc.perform(patch(postPath()+"/pin").contentType(MediaType.APPLICATION_JSON).content("{\"pinned\":true}")).andExpect(status().isUnauthorized());
    }
    @Test void deletingPostCascadesOnlyItsComments() throws Exception {
        comment(author,"Deleted with post");
        long otherPost=createPost(author,category,"Other","Body","PLAIN");
        mvc.perform(body(auth(post(base(owner)+"/posts/"+otherPost+"/comments"),other),Map.of("content","Kept"))).andExpect(status().isCreated());
        mvc.perform(auth(delete(postPath()),owner)).andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("select count(*) from post_comment where post_id=?",Long.class,postId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from post_comment where post_id=?",Long.class,otherPost)).isEqualTo(1);
    }
    @Test void kickedCommentAuthorIsAnonymizedAndCannotReturn() throws Exception {
        comment(author,"Historical comment");
        groups.removeMember(owner.groupId,author.memberId,new github.partysync.groupmember.auth.MemberPrincipal(owner.memberId,owner.groupId,"Owner",github.partysync.groupmember.GroupRole.OWNER));
        mvc.perform(auth(get(commentPath()),owner)).andExpect(status().isOk()).andExpect(jsonPath("$.content[0].authorNickname").value("탈퇴한 사용자"));
        mvc.perform(auth(get(commentPath()),author)).andExpect(status().isUnauthorized());
        assertThat(jdbc.queryForObject("select count(*) from post_comment where author_id=?",Long.class,author.memberId)).isEqualTo(1);
    }
    @Test void databaseRejectsCrossGroupCommentReferences() {
        assertThatThrownBy(()->jdbc.update("insert into post_comment(group_id,post_id,author_id,content,created_at,updated_at) values(?,?,?,?,now(),now())",owner.groupId,postId,foreign.memberId,"Bad")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    @Test void ownerOnlyPinAndExplicitStateIsIdempotent() throws Exception {
        for(var denied:List.of(author,other,foreign)) mvc.perform(body(auth(patch(postPath()+"/pin"),denied),Map.of("pinned",true))).andExpect(status().isForbidden());
        var before=jdbc.queryForMap("select id,author_id,content from post where id=?",postId);
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",true))).andExpect(status().isOk()).andExpect(jsonPath("$.pinned").value(true));
        var timestamp=jdbc.queryForObject("select updated_at from post where id=?",java.time.LocalDateTime.class,postId);
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",true))).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select updated_at from post where id=?",java.time.LocalDateTime.class,postId)).isEqualTo(timestamp);
        assertThat(jdbc.queryForMap("select id,author_id,content from post where id=?",postId)).isEqualTo(before);
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",false))).andExpect(jsonPath("$.pinned").value(false));
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",false))).andExpect(jsonPath("$.pinned").value(false));
    }
    @Test void pinsHaveSingleStableOrderWithinFilterAndPagination() throws Exception {
        long second=createPost(author,category,"Second","Body","PLAIN"),third=createPost(author,category,"Third","Body","PLAIN");
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",true))).andExpect(status().isOk());
        var ids=new ArrayList<Long>();
        for(int page=0;page<3;page++){
            var result=node(mvc.perform(auth(get(base(owner)+"/posts?size=1&page="+page+"&categoryId="+category),author)).andExpect(status().isOk()).andReturn());
            ids.add(result.get("content").get(0).get("postId").asLong());
            assertThat(result.get("totalElements").asLong()).isEqualTo(3);
        }
        assertThat(ids).containsExactly(postId,third,second).doesNotHaveDuplicates();
        mvc.perform(auth(get(postPath()),author)).andExpect(jsonPath("$.pinned").value(true));
    }
    @Test void markdownRoundTripAndLegacyBodyPreserved() throws Exception {
        String value="## Heading\n**Bold** *italic* __underline__ ~~strike~~\n- Item\n> Quote\n[Link](https://example.com)";
        long id=createPost(author,category,"Rich",value,"MARKDOWN_V1");
        mvc.perform(auth(get(base(owner)+"/posts/"+id),owner)).andExpect(jsonPath("$.content").value(value)).andExpect(jsonPath("$.contentFormat").value("MARKDOWN_V1"));
        String legacy="  Legacy **literal**\n\n\t ";
        jdbc.update("update post set content=? where id=?",legacy,postId);
        mvc.perform(body(auth(put(postPath()),author),Map.of("categoryId",category,"title","Rename","content",legacy,"contentFormat","PLAIN"))).andExpect(status().isOk()).andExpect(jsonPath("$.content").value(legacy));
    }
    @Test void markdownCodeShowsLinkSyntaxWithoutRequiringAnAbsoluteUrl() throws Exception {
        String value="`[파일](../guide.md)`\n```md\n[예시](../other.md)\n```\n[안전](https://example.com)";
        long id=createPost(author,category,"Code examples",value,"MARKDOWN_V1");
        mvc.perform(auth(get(base(owner)+"/posts/"+id),owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.content").value(value));
    }
    @ParameterizedTest @ValueSource(strings={"javascript:alert(1)","data:text/html,x","//example.com","ftp://example.com","https://user:pass@example.com","https://example.com/ bad"})
    void unsafeMarkdownLinksRejected(String url) throws Exception {
        mvc.perform(body(auth(post(base(owner)+"/posts"),author),Map.of("categoryId",category,"title","Bad","content","[Link]("+url+")","contentFormat","MARKDOWN_V1"))).andExpect(status().isBadRequest());
    }
    @ParameterizedTest @ValueSource(strings={""," ","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"})
    void commentInvalidInputAndLimits(String value) throws Exception {
        String content=value.length()>50 ? "x".repeat(501) : value;
        mvc.perform(body(auth(post(commentPath()),author),Map.of("content",content))).andExpect(status().isBadRequest());
    }
    @Test void malformedRequestsAreRejected() throws Exception {
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of())).andExpect(status().isBadRequest());
        mvc.perform(body(auth(post(base(owner)+"/posts"),author),Map.of("categoryId",category,"title","Bad","content","Body","contentFormat","HTML"))).andExpect(status().isBadRequest());
        mvc.perform(auth(get(commentPath()+"?after=-1"),owner)).andExpect(status().isBadRequest());
        mvc.perform(auth(get(commentPath()+"?size=51"),owner)).andExpect(status().isBadRequest());
    }
    @Test void failedCommentSaveDoesNotPersistOrDamagePost() throws Exception {
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected")).when(comments).saveAndFlush(any(PostComment.class));
        mvc.perform(body(auth(post(commentPath()),author),Map.of("content","Failed"))).andExpect(status().isInternalServerError());
        assertThat(jdbc.queryForObject("select count(*) from post_comment where post_id=?",Long.class,postId)).isZero();
        assertThat(jdbc.queryForObject("select title from post where id=?",String.class,postId)).isEqualTo("Original");
    }
    @Test void failedPinSaveRollsBackState() throws Exception {
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected")).when(posts).flush();
        mvc.perform(body(auth(patch(postPath()+"/pin"),owner),Map.of("pinned",true))).andExpect(status().isInternalServerError());
        assertThat(jdbc.queryForObject("select pinned from post where id=?",Boolean.class,postId)).isFalse();
    }
    @Test void v7ToV8MigrationPreservesLegacyRows() {
        String schema="phase03_migration_"+UUID.randomUUID().toString().replace("-","");
        Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).target("7").load().migrate();
        jdbc.update("insert into "+schema+".groups(id,name,invite_code,created_at,updated_at) values(1,'Legacy','unique',now(),now())");
        jdbc.update("insert into "+schema+".group_member(id,group_id,nickname,role,access_token_hash,joined_at,active) values(1,1,'Legacy','OWNER','legacy-token-hash',now(),true)");
        jdbc.update("insert into "+schema+".game_category(id,group_id,name,created_at) values(1,1,'Legacy',now())");
        jdbc.update("insert into "+schema+".post(id,group_id,game_category_id,author_id,title,content,created_at,updated_at) values(1,1,1,1,'Legacy','  **plain** <script>text</script>  ',now(),now())");
        var before=jdbc.queryForMap("select id,author_id,content,created_at,updated_at from "+schema+".post where id=1");
        Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load().migrate();
        assertThat(jdbc.queryForMap("select id,author_id,content,created_at,updated_at from "+schema+".post where id=1")).isEqualTo(before);
        assertThat(jdbc.queryForObject("select pinned from "+schema+".post where id=1",Boolean.class)).isFalse();
        assertThat(jdbc.queryForObject("select content_format from "+schema+".post where id=1",String.class)).isEqualTo("PLAIN");
    }
    long comment(Access access,String content)throws Exception { return node(mvc.perform(body(auth(post(commentPath()),access),Map.of("content",content))).andExpect(status().isCreated()).andReturn()).get("commentId").asLong(); }
    long createPost(Access access,long category,String title,String content,String format)throws Exception { return node(mvc.perform(body(auth(post(base(access)+"/posts"),access),Map.of("categoryId",category,"title",title,"content",content,"contentFormat",format))).andExpect(status().isCreated()).andReturn()).get("postId").asLong(); }
    String postPath(){return base(owner)+"/posts/"+postId;} String commentPath(){return postPath()+"/comments";}
    String base(Access a){return "/api/groups/"+a.groupId;}
    Access access(GroupResponses.Created v){return new Access(v.group().groupId(),v.member().memberId(),v.memberAccessToken());}
    MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder request,Access access){return request.header("Authorization","Bearer "+access.token);}
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request,Object value){return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(value));}
    JsonNode node(MvcResult result){return json.readTree(result.getResponse().getContentAsByteArray());}
    record Access(long groupId,long memberId,String token){@Override public String toString(){return "Access[redacted]";}}
}
