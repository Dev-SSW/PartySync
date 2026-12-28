package github.partysync.jukebox;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;

@Service
public class JukeboxService {
 private final JdbcTemplate db;
 private final GroupService groups;
 private final YoutubeMetadataLookup metadata;
 private final TransactionTemplate transactions;
 private static final Pattern VIDEO_ID=Pattern.compile("^[A-Za-z0-9_-]{11}$");
 public JukeboxService(JdbcTemplate db,GroupService groups,YoutubeMetadataLookup metadata,TransactionTemplate transactions) {
    this.db=db;this.groups=groups;this.metadata=metadata;this.transactions=transactions;
 }
 public record Playlist(long playlistId,long groupId,String name,boolean isDefault,int trackCount,long orderVersion,Instant createdAt) {}
 public record Track(long trackId,long playlistId,String provider,String videoId,
                     String title,String artist,int position,long addedByMemberId,String addedByNickname,Instant createdAt) {}
 public record Details(Playlist playlist,List<Track> tracks) {}
 public record Title(String name) {}
 public record Add(String videoId,String title,String artist) {}
 public record Edit(String title,String artist) {}
 public record Reorder(List<Long> orderedTrackIds,long expectedOrderVersion) {}

 private ApiException invalid(String message){return new ApiException(HttpStatus.BAD_REQUEST,"INVALID_JUKEBOX",message);}
 private ApiException missing(){return new ApiException(HttpStatus.NOT_FOUND,"JUKEBOX_NOT_FOUND","플레이리스트 또는 곡을 찾을 수 없습니다.");}
 private ApiException conflict(String message){return new ApiException(HttpStatus.CONFLICT,"JUKEBOX_CONFLICT",message);}
 private void require(long groupId,MemberPrincipal actor){groups.requireGroupMember(groupId,actor);}
 private String validateName(String name) {
    String value=name==null?"":name.strip();
    if(value.isBlank()||value.length()>80)throw invalid("플레이리스트 이름은 1~80자여야 합니다.");
    return value;
 }
 private String validateText(String value,int max,boolean optional) {
    String text=value==null?"":value.strip();
    if(text.length()>max||(!optional&&text.isBlank()))throw invalid("곡 제목 또는 가수 이름을 확인하세요.");
    return text;
 }
 private static Playlist playlist(ResultSet r) throws SQLException {
    return new Playlist(r.getLong("id"),r.getLong("group_id"),r.getString("name"),
      r.getBoolean("is_default"),r.getInt("track_count"),r.getLong("order_version"),r.getTimestamp("created_at").toInstant());
 }
 private static Track track(ResultSet r) throws SQLException {
    return new Track(r.getLong("id"),r.getLong("playlist_id"),r.getString("provider"),
      r.getString("video_id"),r.getString("title"),r.getString("artist"),r.getInt("position"),r.getLong("added_by_member_id"),
      r.getString("nickname"),r.getTimestamp("created_at").toInstant());
 }
 /** Default recommendation list is created on first access, atomically and only once. */
 private void ensureDefault(long groupId) {
    db.update("""
      INSERT INTO jukebox_playlist(group_id,creator_member_id,name,is_default)
      VALUES(?,NULL,'전체 추천곡',true)
      ON CONFLICT DO NOTHING
      """,groupId);
 }
 private List<Playlist> all(long groupId) {
    return db.query("""
      SELECT p.*, (SELECT count(*) FROM jukebox_track t WHERE t.playlist_id=p.id) track_count
      FROM jukebox_playlist p WHERE p.group_id=?
      ORDER BY p.is_default DESC,p.created_at,p.id
      """,(r,i)->playlist(r),groupId);
 }
 private Playlist find(long groupId,long id,boolean lock) {
    var rows=db.query("""
      SELECT p.*,(SELECT count(*) FROM jukebox_track t WHERE t.playlist_id=p.id) track_count
      FROM jukebox_playlist p WHERE p.group_id=? AND p.id=?
      """+(lock?" FOR UPDATE OF p":""),(r,i)->playlist(r),groupId,id);
    if(rows.isEmpty())throw missing();
    return rows.getFirst();
 }
 @Transactional
 public List<Playlist> list(long groupId,MemberPrincipal actor) {
    require(groupId,actor);ensureDefault(groupId);return all(groupId);
 }
 @Transactional(readOnly=true)
 public Details get(long groupId,long playlistId,MemberPrincipal actor) {
    require(groupId,actor);
    Playlist p=find(groupId,playlistId,false);
    return new Details(p,db.query("""
      SELECT t.*,CASE WHEN m.active THEN m.nickname ELSE '탈퇴한 사용자' END nickname
      FROM jukebox_track t JOIN group_member m
        ON m.id=t.added_by_member_id AND m.group_id=t.group_id
      WHERE t.group_id=? AND t.playlist_id=? ORDER BY t.position,t.id
      """,(r,i)->track(r),groupId,playlistId));
 }
 @Transactional
 public Playlist create(long groupId,MemberPrincipal actor,Title request) {
    require(groupId,actor);
    String name=validateName(request==null?null:request.name());
    if("전체 추천곡".equalsIgnoreCase(name))throw conflict("기본 플레이리스트 이름은 사용할 수 없습니다.");
    db.queryForList("SELECT id FROM groups WHERE id=? FOR UPDATE",groupId);
    ensureDefault(groupId);
    if(all(groupId).size()>=21)throw conflict("커스텀 플레이리스트는 최대 20개까지 만들 수 있습니다.");
    try {
      Long id=db.queryForObject("""
        INSERT INTO jukebox_playlist(group_id,creator_member_id,name)
        VALUES(?,?,?) RETURNING id
        """,Long.class,groupId,actor.groupMemberId(),name);
      return find(groupId,id,false);
    } catch(DuplicateKeyException duplicate) {
      throw conflict("이미 같은 이름의 플레이리스트가 있습니다.");
    }
 }
 @Transactional
 public Playlist rename(long groupId,long id,MemberPrincipal actor,Title request) {
    require(groupId,actor);Playlist old=find(groupId,id,true);
    if(old.isDefault())throw invalid("전체 추천곡의 이름은 변경할 수 없습니다.");
    String name=validateName(request==null?null:request.name());
    if("전체 추천곡".equalsIgnoreCase(name))throw conflict("기본 플레이리스트 이름은 사용할 수 없습니다.");
    try {
      db.update("UPDATE jukebox_playlist SET name=?,updated_at=now() WHERE id=?",name,id);
      return find(groupId,id,false);
    } catch(DuplicateKeyException duplicate) {
      throw conflict("이미 같은 이름의 플레이리스트가 있습니다.");
    }
 }
 @Transactional
 public void delete(long groupId,long id,MemberPrincipal actor) {
    require(groupId,actor);Playlist old=find(groupId,id,true);
    if(old.isDefault())throw invalid("전체 추천곡은 삭제할 수 없습니다.");
    db.update("DELETE FROM jukebox_playlist WHERE id=? AND group_id=?",id,groupId);
 }
 @Transactional(propagation=Propagation.NOT_SUPPORTED)
 public Track add(long groupId,long playlistId,MemberPrincipal actor,Add request) {
    require(groupId,actor);
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from group_member where id=? and group_id=? and active)",
      Boolean.class,actor.groupMemberId(),groupId)))
      throw new ApiException(HttpStatus.FORBIDDEN,"FORBIDDEN","접근 권한이 없습니다.");
    if(request==null || request.videoId()==null || !VIDEO_ID.matcher(request.videoId()).matches())
      throw invalid("YouTube 영상 ID를 확인하세요.");
    find(groupId,playlistId,false);
    // The caller supplies only a validated ID. Metadata is fetched from a fixed
    // provider endpoint before taking the playlist write lock.
    String title=request.title()==null?"":request.title().strip();
    String artist=request.artist()==null?"":request.artist().strip();
    if(title.isEmpty()) {
      var info=metadata.lookup(request.videoId());
      title=info==null?"YouTube 영상 · "+request.videoId():info.title();
      if(artist.isEmpty() && info!=null)artist=info.channelName();
    }
    String validTitle=validateText(title,200,false);
    String validArtist=validateText(artist,120,true);
    return transactions.execute(status -> insertTrack(groupId,playlistId,actor,request.videoId(),validTitle,validArtist));
 }

 private Track insertTrack(long groupId,long playlistId,MemberPrincipal actor,String videoId,String title,String artist) {
    require(groupId,actor);
    find(groupId,playlistId,true);
    int count=db.queryForObject("SELECT count(*) FROM jukebox_track WHERE playlist_id=?",Integer.class,playlistId);
    if(count>=200)throw conflict("한 플레이리스트에는 최대 200곡까지 추가할 수 있습니다.");
    Integer position=db.queryForObject("SELECT COALESCE(MAX(position),-1)+1 FROM jukebox_track WHERE playlist_id=?",
      Integer.class,playlistId);
    var ids=db.query("""
      INSERT INTO jukebox_track(playlist_id,group_id,added_by_member_id,video_id,title,artist,position)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(playlist_id,provider,video_id) DO NOTHING
      RETURNING id
      """,(r,i)->r.getLong(1),playlistId,groupId,actor.groupMemberId(),videoId,title,artist,position);
    if(ids.isEmpty())throw conflict("이미 플레이리스트에 추가된 곡입니다.");
    db.update("UPDATE jukebox_playlist SET updated_at=now(),order_version=order_version+1 WHERE id=?",playlistId);
    return db.queryForObject("""
      SELECT t.*,m.nickname FROM jukebox_track t
      JOIN group_member m ON m.id=t.added_by_member_id WHERE t.id=?
      """,(r,i)->track(r),ids.getFirst());
 }
 @Transactional
 public Track edit(long groupId,long playlistId,long trackId,MemberPrincipal actor,Edit request) {
    require(groupId,actor);
    find(groupId,playlistId,true);
    String title=validateText(request==null?null:request.title(),200,false);
    String artist=validateText(request==null?null:request.artist(),120,true);
    if(db.update("UPDATE jukebox_track SET title=?,artist=? WHERE id=? AND group_id=? AND playlist_id=?",
      title,artist,trackId,groupId,playlistId)!=1)throw missing();
    db.update("UPDATE jukebox_playlist SET updated_at=now() WHERE id=?",playlistId);
    return db.queryForObject("""
      SELECT t.*,CASE WHEN m.active THEN m.nickname ELSE '탈퇴한 사용자' END nickname
      FROM jukebox_track t JOIN group_member m ON m.id=t.added_by_member_id
      WHERE t.id=? AND t.group_id=? AND t.playlist_id=?
      """,(r,i)->track(r),trackId,groupId,playlistId);
 }
 @Transactional
 public Details reorder(long groupId,long playlistId,MemberPrincipal actor,Reorder request) {
    require(groupId,actor);
    Playlist before=find(groupId,playlistId,true);
    if(request==null||request.orderedTrackIds()==null||request.expectedOrderVersion()!=before.orderVersion())
      throw conflict("재생 목록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.");
    List<Long> actual=db.queryForList(
      "SELECT id FROM jukebox_track WHERE playlist_id=? AND group_id=? ORDER BY position,id",
      Long.class,playlistId,groupId);
    List<Long> wanted=request.orderedTrackIds();
    if(wanted.size()!=actual.size()||wanted.stream().anyMatch(Objects::isNull)
        ||new HashSet<>(wanted).size()!=wanted.size()||!new HashSet<>(wanted).equals(new HashSet<>(actual)))
      throw invalid("현재 플레이리스트의 모든 곡을 한 번씩 지정해야 합니다.");
    for(int index=0;index<wanted.size();index++) {
      db.update("UPDATE jukebox_track SET position=? WHERE id=? AND playlist_id=? AND group_id=?",
        index,wanted.get(index),playlistId,groupId);
    }
    db.update("UPDATE jukebox_playlist SET order_version=order_version+1,updated_at=now() WHERE id=?",playlistId);
    return get(groupId,playlistId,actor);
 }
 @Transactional
 public void remove(long groupId,long playlistId,long trackId,MemberPrincipal actor) {
    require(groupId,actor);find(groupId,playlistId,true);
    if(db.update("DELETE FROM jukebox_track WHERE id=? AND group_id=? AND playlist_id=?",
      trackId,groupId,playlistId)!=1)throw missing();
    db.update("UPDATE jukebox_playlist SET updated_at=now(),order_version=order_version+1 WHERE id=?",playlistId);
 }
}
