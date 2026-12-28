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
import org.springframework.transaction.annotation.Propagation;
import github.partysync.support.ServiceDesk;

import java.time.Instant;
import java.util.UUID;

/** Account and its active party memberships are deleted atomically, without deleting other parties. */
@Service
public class AccountDeletionService {
    private final UserAccountRepository users;
    private final UserSessionRepository sessions;
    private final GroupMemberRepository members;
    private final GroupService parties;
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;
    private final ServiceDesk desk;
    private final AccountErasureRecovery recovery;

    public AccountDeletionService(UserAccountRepository users, UserSessionRepository sessions,
                                  GroupMemberRepository members, GroupService parties,
                                  JdbcTemplate jdbc, PasswordEncoder passwords, ServiceDesk desk,
                                  AccountErasureRecovery recovery) {
        this.users = users; this.sessions = sessions; this.members = members;
        this.parties = parties; this.jdbc = jdbc; this.passwords = passwords;
        this.desk = desk; this.recovery = recovery;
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
        remove(user.getId(), AccountErasureJournal.Source.SELF);
    }

    @Transactional
    public void deleteByAdministrator(Object principal, long userId, String loginId, String reason,
                                        boolean identityVerified, boolean confirmed) {
        if (!desk.admin(principal) || desk.reservedAdministrator(userId) ||
            ((AccountPrincipal) principal).userId().equals(userId))
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "탈퇴 처리 권한이 없습니다.");
        if (!identityVerified || !confirmed || loginId == null || reason == null ||
            reason.strip().length() < 10 || reason.strip().length() > 500)
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "본인 확인, 대상 아이디 및 탈퇴 사유를 확인해 주세요.");
        var target = jdbc.queryForList("SELECT login_id FROM user_account WHERE id=? FOR UPDATE", String.class, userId);
        if (target.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "탈퇴 대상을 찾을 수 없습니다.");
        if (!target.getFirst().equals(loginId))
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "대상 아이디가 일치하지 않습니다.");
        sessions.findAllLockedForAccount(userId);
        dbAudit((AccountPrincipal) principal, userId, reason.strip());
        remove(userId, AccountErasureJournal.Source.ADMIN);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void replay(UUID identity) {
        var ids = jdbc.queryForList("SELECT id FROM user_account WHERE erasure_identity=? FOR UPDATE", Long.class, identity);
        if (!ids.isEmpty()) {
            long id = ids.getFirst();
            sessions.findAllLockedForAccount(id);
            remove(id, null);
        }
    }

    private void dbAudit(AccountPrincipal actor, long id, String reason) {
        jdbc.update("INSERT INTO service_audit_log(admin_user_id,action,detail) VALUES (?,?,?)",
            actor.userId(), "ACCOUNT_DELETE", "회원 #" + id + " 탈퇴. 사유: " + reason);
    }

    private void remove(long userId, AccountErasureJournal.Source source) {
        // Read identifiers, not GroupMember entities: owner transfer can commit between this
        // query and the per-party lock, so a preloaded role would be stale in the JPA context.
        // GroupService.leave obtains the group lock then validates the current DB role.
        var membershipKeys = members.findActiveMemberKeysForAccount(userId);
        for (Object[] membershipKey : membershipKeys) {
            Long memberId = (Long) membershipKey[0];
            Long groupId = (Long) membershipKey[1];
            parties.leave(groupId, new MemberPrincipal(memberId, groupId, "", GroupRole.MEMBER));
        }
        if (source != null) recovery.prepare(userId, source);
        jdbc.update("delete from account_refresh_token where user_session_id in (select id from user_session where user_id=?)", userId);
        jdbc.update("delete from push_subscription where user_session_id in (select id from user_session where user_id=?)", userId);
        jdbc.update("delete from member_session where user_session_id in (select id from user_session where user_id=?)", userId);
        jdbc.update("delete from user_session where user_id=?", userId);
        // The current JPA persistence context still contains UserSession -> UserAccount
        // references. JPA remove(user) would flag the account as transient before flushing
        // those managed sessions, despite their rows already being deleted via JDBC.
        // Delete the parent through the same JDBC transaction after all children.
        if (jdbc.update("delete from user_account where id=?", userId) != 1)
            throw AccountService.unauthorized();
    }
}
