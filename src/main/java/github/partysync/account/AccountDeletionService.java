package github.partysync.account;

import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.GroupMember;
import github.partysync.groupmember.GroupMemberRepository;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;

/** Account and its active party memberships are deleted atomically, without deleting other parties. */
@Service
public class AccountDeletionService {
    private final UserAccountRepository users;
    private final UserSessionRepository sessions;
    private final GroupMemberRepository members;
    private final GroupService parties;
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;

    public AccountDeletionService(UserAccountRepository users, UserSessionRepository sessions,
                                  GroupMemberRepository members, GroupService parties,
                                  JdbcTemplate jdbc, PasswordEncoder passwords) {
        this.users = users; this.sessions = sessions; this.members = members;
        this.parties = parties; this.jdbc = jdbc; this.passwords = passwords;
    }

    @Transactional
    public void delete(AccountPrincipal principal, String password) {
        if (principal == null) throw AccountService.unauthorized();
        UserAccount user = users.findForAuthentication(principal.loginId())
            .orElseThrow(AccountService::unauthorized);
        if (!user.getId().equals(principal.userId())) throw AccountService.unauthorized();
        // Match session-then-party writers, and block new sign-ins with the account lock above.
        var lockedSessions = sessions.findAllLockedForAccount(user.getId());
        Instant now = Instant.now();
        if (lockedSessions.stream().noneMatch(s -> s.getId().equals(principal.userSessionId()) && s.active(now)))
            throw AccountService.unauthorized();
        if (!passwords.matches(password, user.getPasswordHash()))
            throw new ApiException(HttpStatus.BAD_REQUEST, "CURRENT_PASSWORD_INVALID", "현재 비밀번호를 확인해 주세요.");

        // Read identifiers, not GroupMember entities: owner transfer can commit between this
        // query and the per-party lock, so a preloaded role would be stale in the JPA context.
        // GroupService.leave obtains the group lock then validates the current DB role.
        var membershipKeys = members.findActiveMemberKeysForAccount(user.getId());
        for (Object[] membershipKey : membershipKeys) {
            Long memberId = (Long) membershipKey[0];
            Long groupId = (Long) membershipKey[1];
            parties.leave(groupId, new MemberPrincipal(memberId, groupId, "", GroupRole.MEMBER));
        }
        jdbc.update("delete from account_refresh_token where user_session_id in (select id from user_session where user_id=?)", user.getId());
        jdbc.update("delete from push_subscription where user_session_id in (select id from user_session where user_id=?)", user.getId());
        jdbc.update("delete from member_session where user_session_id in (select id from user_session where user_id=?)", user.getId());
        jdbc.update("delete from user_session where user_id=?", user.getId());
        // The current JPA persistence context still contains UserSession -> UserAccount
        // references. JPA remove(user) would flag the account as transient before flushing
        // those managed sessions, despite their rows already being deleted via JDBC.
        // Delete the parent through the same JDBC transaction after all children.
        if (jdbc.update("delete from user_account where id=?", user.getId()) != 1)
            throw AccountService.unauthorized();
    }
}
