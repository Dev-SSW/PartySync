package github.partysync.group;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Explicit party-scoped deletion. Account sessions and refresh tokens are intentionally shared. */
@Repository
public class PartyDeletionRepository {
    private final JdbcTemplate jdbc;
    public PartyDeletionRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteContents(Long groupId) {
        jdbc.update("delete from in_app_notification where group_id=?", groupId);
        jdbc.update("delete from party_chat_read_state where group_id=?", groupId);
        jdbc.update("delete from party_chat_message where group_id=?", groupId);
        jdbc.update("delete from recruitment where group_id=?", groupId);
        jdbc.update("delete from jukebox_playlist where group_id=?", groupId);
        jdbc.update("delete from push_delivery where actor_id in (select id from group_member where group_id=?) or subscription_id in (select s.id from push_subscription s join group_member m on m.id=s.group_member_id where m.group_id=?)", groupId, groupId);
        jdbc.update("delete from push_subscription where group_member_id in (select id from group_member where group_id=?)", groupId);
        jdbc.update("delete from member_session where group_member_id in (select id from group_member where group_id=?)", groupId);
        jdbc.update("delete from availability_override_slot where availability_override_id in (select o.id from availability_override o join group_member m on m.id=o.group_member_id where m.group_id=?)", groupId);
        jdbc.update("delete from availability_override where group_member_id in (select id from group_member where group_id=?)", groupId);
        jdbc.update("delete from weekly_availability where group_member_id in (select id from group_member where group_id=?)", groupId);
        jdbc.update("delete from post_comment where group_id=?", groupId);
        jdbc.update("delete from post where group_id=?", groupId);
        jdbc.update("delete from game_category where group_id=?", groupId);
        jdbc.update("delete from group_member where group_id=?", groupId);
        jdbc.update("delete from groups where id=?", groupId);
    }
}
