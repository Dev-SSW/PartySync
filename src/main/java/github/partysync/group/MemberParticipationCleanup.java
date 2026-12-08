package github.partysync.group;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Delete private participation, preserve shared authored content with anonymized author. */
@Repository
public class MemberParticipationCleanup {
    private final JdbcTemplate jdbc;
    public MemberParticipationCleanup(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteMemberParticipation(Long memberId) {
        jdbc.update("update recruitment set version=version+1 where id in (select recruitment_id from recruitment_response where member_id=?)", memberId);
        jdbc.update("delete from recruitment_response where member_id=?", memberId);
        // Board ballots own selections through ON DELETE CASCADE. A former member must not leave a vote behind.
        jdbc.update("delete from board_poll_ballot where member_id=?", memberId);
        jdbc.update("delete from notification_push_preference where member_id=?", memberId);
        jdbc.update("delete from in_app_notification where recipient_id=?", memberId);
        jdbc.update("delete from party_chat_read_state where member_id=?", memberId);
    }
}
