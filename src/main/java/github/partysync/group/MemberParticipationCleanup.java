package github.partysync.group;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Delete private participation, preserve shared authored content with anonymized author. */
@Repository
public class MemberParticipationCleanup {
    private final JdbcTemplate jdbc;
    private final github.partysync.recruitment.RecruitmentSettlement settlement;
    private final github.partysync.discord.DiscordOutbox discord;
    public MemberParticipationCleanup(JdbcTemplate jdbc,github.partysync.recruitment.RecruitmentSettlement settlement,github.partysync.discord.DiscordOutbox discord) { this.jdbc = jdbc;this.settlement=settlement;this.discord=discord; }
    public void captureDue(Long groupId){settlement.captureDue(groupId);}

    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteMemberParticipation(Long memberId) {
        jdbc.update("update recruitment set version=version+1 where id in (select recruitment_id from recruitment_response where member_id=?)", memberId);
        jdbc.update("delete from daily_attendance where member_id=?", memberId);
        discord.memberRemoved(memberId);
        jdbc.update("delete from recruitment_response where member_id=?", memberId);
        jdbc.update("delete from notification_push_preference where member_id=?", memberId);
        jdbc.update("delete from in_app_notification where recipient_id=?", memberId);
        jdbc.update("delete from party_chat_read_state where member_id=?", memberId);
    }
}
