package github.partysync.jukebox;

import github.partysync.group.*;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.support.TestDatabaseInitializer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.MediaType;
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
class JukeboxIntegrationTest {
 @Autowired MockMvc mvc;
 @Autowired ObjectMapper mapper;
 @Autowired GroupService groups;
 @Autowired JukeboxService service;
 @Autowired JdbcTemplate db;
 record Access(long group,long member,String token) {}
 Access owner,guest,foreign;
 @BeforeEach void setup() {
   var created=groups.create(new GroupRequests.Create("Music",null,"Host"));
   owner=new Access(created.group().groupId(),created.member().memberId(),created.memberAccessToken());
   var member=groups.join(new GroupRequests.Join(created.inviteCode(),"Guest"));
   guest=new Access(owner.group,member.member().memberId(),member.memberAccessToken());
   var elsewhere=groups.create(new GroupRequests.Create("Other",null,"Other"));
   foreign=new Access(elsewhere.group().groupId(),elsewhere.member().memberId(),elsewhere.memberAccessToken());
 }
 @AfterEach void cleanup() {
   db.execute("truncate groups restart identity cascade");
   db.execute("truncate user_account restart identity cascade");
 }
 String path(Access who) {return "/api/groups/"+who.group+"/jukebox/playlists";}
 MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder r,Access actor) {
   return r.header("Authorization","Bearer "+actor.token);
 }
 MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder r,Object payload) throws Exception {
   return r.contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsString(payload));
 }
 JsonNode node(byte[] data) throws Exception { return mapper.readTree(data); }
 long create(Access who,String name) throws Exception {
   var result=mvc.perform(body(auth(post(path(who)),who),Map.of("name",name)))
     .andExpect(status().isCreated()).andReturn();
   return node(result.getResponse().getContentAsByteArray()).get("playlistId").asLong();
 }
 long add(Access who,long id,String video) throws Exception {
   var result=mvc.perform(body(auth(post(path(who)+"/"+id+"/tracks"),who),
         Map.of("videoId",video,"title","Song","artist","Singer")))
     .andExpect(status().isCreated()).andReturn();
   return node(result.getResponse().getContentAsByteArray()).get("trackId").asLong();
 }

 @Test void defaultPlaylistIsCreatedOnlyOnceAndAllMembersCanAddSongs() throws Exception {
   var p=node(mvc.perform(auth(get(path(owner)),owner)).andExpect(status().isOk())
        .andReturn().getResponse().getContentAsByteArray());
   assertThat(p.size()).isEqualTo(1);
   assertThat(p.get(0).get("name").asText()).isEqualTo("전체 추천곡");
   assertThat(p.get(0).get("isDefault").asBoolean()).isTrue();
   long id=p.get(0).get("playlistId").asLong();
   mvc.perform(auth(get(path(guest)),guest)).andExpect(status().isOk());
   add(guest,id,"M7lc1UVf-VE");
   mvc.perform(auth(get(path(owner)+"/"+id),owner))
      .andExpect(jsonPath("$.tracks.length()").value(1))
      .andExpect(jsonPath("$.tracks[0].addedByNickname").value("Guest"));
   assertThat(db.queryForObject("select count(*) from jukebox_playlist where group_id=?",
      Integer.class,owner.group)).isEqualTo(1);
   mvc.perform(auth(delete(path(owner)+"/"+id),owner)).andExpect(status().isBadRequest());
   mvc.perform(body(auth(patch(path(owner)+"/"+id),owner),Map.of("name","Rename")))
      .andExpect(status().isBadRequest());
 }

 @Test void customPlaylistIsSharedWithGuestAndDuplicateTrackIsRejected() throws Exception {
   long id=create(owner,"게임 음악");
   long track=add(guest,id,"M7lc1UVf-VE");
   mvc.perform(body(auth(post(path(owner)),owner),Map.of("name","게임 음악")))
      .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("JUKEBOX_CONFLICT"));
   mvc.perform(body(auth(post(path(owner)+"/"+id+"/tracks"),owner),
     Map.of("videoId","M7lc1UVf-VE","title","Song","artist","Singer")))
     .andExpect(status().isConflict());
   mvc.perform(body(auth(post(path(owner)+"/"+id+"/tracks"),owner),
     Map.of("videoId","https://evil.invalid","title","Song","artist","Singer")))
     .andExpect(status().isBadRequest());
   mvc.perform(body(auth(patch(path(guest)+"/"+id),guest),Map.of("name","개선된 음악")))
      .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("개선된 음악"));
   mvc.perform(body(auth(patch(path(owner)+"/"+id),owner),Map.of("name","전체 추천곡")))
      .andExpect(status().isConflict());
   mvc.perform(auth(delete(path(owner)+"/"+id+"/tracks/"+track),owner))
      .andExpect(status().isNoContent());
   mvc.perform(auth(delete(path(owner)+"/"+id),owner)).andExpect(status().isNoContent());
   assertThat(db.queryForObject("select count(*) from jukebox_track where playlist_id=?",
       Integer.class,id)).isZero();
 }

 @Test void cannotReadOrModifyAnotherPartyPlaylistAndPartyDeletionRemovesAllData() throws Exception {
   long id=create(owner,"Private");
   long song=add(owner,id,"M7lc1UVf-VE");
   mvc.perform(auth(get(path(owner)+"/"+id),foreign)).andExpect(status().isForbidden());
   mvc.perform(auth(get(path(foreign)+"/"+id),foreign)).andExpect(status().isNotFound());
   mvc.perform(auth(delete(path(foreign)+"/"+id+"/tracks/"+song),foreign)).andExpect(status().isNotFound());
   mvc.perform(auth(get(path(owner)+"/"+id),owner)).andExpect(jsonPath("$.tracks.length()").value(1));
   groups.delete(owner.group,new MemberPrincipal(owner.member,owner.group,"Host",GroupRole.OWNER),
       new GroupRequests.Delete("Music"));
   assertThat(db.queryForObject("select count(*) from jukebox_playlist where group_id=?",Integer.class,owner.group)).isZero();
   assertThat(db.queryForObject("select count(*) from jukebox_track where group_id=?",Integer.class,owner.group)).isZero();
 }
}
