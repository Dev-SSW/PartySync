package github.partysync.jukebox;

import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.util.List;

@RestController
@RequestMapping("/api/groups/{groupId}/jukebox")
public class JukeboxController {
 private final JukeboxService jukebox;
 public JukeboxController(JukeboxService jukebox){this.jukebox=jukebox;}
 @GetMapping("/playlists")
 public List<JukeboxService.Playlist> list(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal member){
   return jukebox.list(groupId,member);
 }
 @PostMapping("/playlists")
 public ResponseEntity<JukeboxService.Playlist> create(@PathVariable long groupId,
   @AuthenticationPrincipal MemberPrincipal member,@RequestBody JukeboxService.Title body) {
    var p=jukebox.create(groupId,member,body);
    return ResponseEntity.created(URI.create("/api/groups/"+groupId+"/jukebox/playlists/"+p.playlistId())).body(p);
 }
 @GetMapping("/playlists/{id}")
 public JukeboxService.Details detail(@PathVariable long groupId,@PathVariable long id,
   @AuthenticationPrincipal MemberPrincipal member){return jukebox.get(groupId,id,member);}
 @PatchMapping("/playlists/{id}")
 public JukeboxService.Playlist rename(@PathVariable long groupId,@PathVariable long id,
   @AuthenticationPrincipal MemberPrincipal member,@RequestBody JukeboxService.Title body){
   return jukebox.rename(groupId,id,member,body);
 }
 @DeleteMapping("/playlists/{id}")
 public ResponseEntity<Void> delete(@PathVariable long groupId,@PathVariable long id,
   @AuthenticationPrincipal MemberPrincipal member){
    jukebox.delete(groupId,id,member);return ResponseEntity.noContent().build();
 }
 @PostMapping("/playlists/{id}/tracks")
 public ResponseEntity<JukeboxService.Track> add(@PathVariable long groupId,@PathVariable long id,
   @AuthenticationPrincipal MemberPrincipal member,@RequestBody JukeboxService.Add body){
    var track=jukebox.add(groupId,id,member,body);
    return ResponseEntity.created(URI.create("/api/groups/"+groupId+"/jukebox/playlists/"+id+"/tracks/"+track.trackId())).body(track);
 }
 @PatchMapping("/playlists/{id}/tracks/{trackId}")
 public JukeboxService.Track edit(@PathVariable long groupId,@PathVariable long id,@PathVariable long trackId,
   @AuthenticationPrincipal MemberPrincipal member,@RequestBody JukeboxService.Edit body) {
    return jukebox.edit(groupId,id,trackId,member,body);
 }
 @PutMapping("/playlists/{id}/tracks/order")
 public JukeboxService.Details reorder(@PathVariable long groupId,@PathVariable long id,
   @AuthenticationPrincipal MemberPrincipal member,@RequestBody JukeboxService.Reorder body) {
    return jukebox.reorder(groupId,id,member,body);
 }
 @DeleteMapping("/playlists/{id}/tracks/{trackId}")
 public ResponseEntity<Void> remove(@PathVariable long groupId,@PathVariable long id,@PathVariable long trackId,
   @AuthenticationPrincipal MemberPrincipal member){
   jukebox.remove(groupId,id,trackId,member);return ResponseEntity.noContent().build();
 }
}
