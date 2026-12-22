package github.partysync.account;

import github.partysync.common.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.MessageDigest;
import java.security.SecureRandom;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/** No contact information is collected. Raw one-time codes are never persisted. */
@Service
public class RecoveryCodeService {
    private static final int CODE_COUNT = 8;
    private static final Pattern CODE_PATTERN = Pattern.compile("(?i)([0-9a-f]{4}-){7}[0-9a-f]{4}");
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcTemplate jdbc;
    private final UserAccountRepository users;
    private final UserSessionRepository sessions;
    private final MemberSessionRepository memberSessions;
    private final PasswordEncoder passwords;
    private final Clock clock;
    private final github.partysync.support.ServiceDesk desk;

    public record Issued(List<String> codes) {
        public Issued { codes = List.copyOf(codes); }
        @Override public String toString() { return "Issued[REDACTED]"; }
    }
    public record CodeState(int number, boolean used) { }
    public record Status(boolean issued, int available, int total, List<CodeState> codes) { }

    public RecoveryCodeService(JdbcTemplate jdbc, UserAccountRepository users,
        UserSessionRepository sessions, MemberSessionRepository memberSessions,
        PasswordEncoder passwords, Clock clock, github.partysync.support.ServiceDesk desk) {
        this.jdbc = jdbc; this.users = users; this.sessions = sessions;
        this.memberSessions = memberSessions; this.passwords = passwords; this.clock = clock; this.desk = desk;
    }

    /** The caller must present the current password, even if the session was stolen. */
    @Transactional
    public Issued issue(AccountPrincipal principal, String password) {
        UserAccount user = requireAccount(principal);
        if (!passwords.matches(password, user.getPasswordHash()))
            throw new ApiException(HttpStatus.BAD_REQUEST, "CURRENT_PASSWORD_INVALID", "현재 비밀번호를 확인해 주세요.");
        jdbc.update("delete from account_recovery_code where user_id=?", user.getId());
        List<String> raw = new ArrayList<>(CODE_COUNT);
        for (int i = 1; i <= CODE_COUNT; i++) {
            byte[] entropy = new byte[16]; // 128 random bits, 2^128 possible values.
            RANDOM.nextBytes(entropy);
            String code = HexFormat.of().withUpperCase().formatHex(entropy);
            StringBuilder grouped = new StringBuilder(39);
            for (int part = 0; part < 8; part++) {
                if (part > 0) grouped.append('-');
                grouped.append(code, part * 4, part * 4 + 4);
            }
            jdbc.update("insert into account_recovery_code(user_id,slot,code_hash,issued_at) values(?,?,?,?)",
                user.getId(), i, sha256(code), OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
            raw.add(grouped.toString());
        }
        return new Issued(raw);
    }

    @Transactional(readOnly = true)
    public Status status(AccountPrincipal principal) {
        if (principal == null || sessions.findById(principal.userSessionId())
            .filter(s -> s.getUser().getId().equals(principal.userId()) && s.active(clock.instant())).isEmpty())
            throw AccountService.unauthorized();
        List<CodeState> codes = jdbc.query(
            "select slot, used_at is not null from account_recovery_code where user_id=? order by slot",
            (rs, row) -> new CodeState(rs.getInt(1), rs.getBoolean(2)), principal.userId());
        return new Status(!codes.isEmpty(), (int) codes.stream().filter(c -> !c.used()).count(), codes.size(), codes);
    }

    /** A valid code is consumed exactly once under a row lock; reset revokes every session. */
    @Transactional
    public void reset(String rawLoginId, String rawCode, String newPassword) {
        String loginId = AccountInput.loginId(rawLoginId);
        AccountInput.validatePassword(newPassword);
        // Match the UI's paste behavior: surrounding whitespace is not part of a recovery secret.
        String normalizedCode = rawCode == null ? null : rawCode.strip();
        boolean formatted = normalizedCode != null && CODE_PATTERN.matcher(normalizedCode).matches();
        String invalid = "복구 코드가 올바르지 않거나 이미 사용되었습니다.";
        UserAccount user = loginId == null ? null : users.findForAuthentication(loginId).orElse(null);
        if (!formatted || user == null)
            throw new ApiException(HttpStatus.BAD_REQUEST, "RECOVERY_CODE_INVALID", invalid);
        String code = normalizedCode.replace("-", "").toUpperCase(Locale.ROOT);
        int consumed = jdbc.update(
            "update account_recovery_code set used_at=? where user_id=? and code_hash=? and used_at is null",
            OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC), user.getId(), sha256(code));
        if (consumed != 1)
            throw new ApiException(HttpStatus.BAD_REQUEST, "RECOVERY_CODE_INVALID", invalid);
        AccountInput.validatePassword(newPassword, desk.reservedAdministrator(user.getId()));
        if (passwords.matches(newPassword, user.getPasswordHash()))
            throw new ApiException(HttpStatus.BAD_REQUEST, "PASSWORD_UNCHANGED", "기존 비밀번호와 다른 새 비밀번호를 사용하세요.");
        user.changePassword(passwords.encode(newPassword));
        users.saveAndFlush(user);
        Instant now = clock.instant();
        sessions.revokeAccount(user.getId(), now);
        memberSessions.revokeAccount(user.getId(), now);
    }

    private UserAccount requireAccount(AccountPrincipal principal) {
        if (principal == null) throw AccountService.unauthorized();
        UserAccount user = users.findForAuthentication(principal.loginId())
            .orElseThrow(AccountService::unauthorized);
        if (!Objects.equals(user.getId(), principal.userId()) ||
            sessions.findById(principal.userSessionId())
                .filter(s -> Objects.equals(s.getUser().getId(), user.getId()) && s.active(clock.instant()))
                .isEmpty()) throw AccountService.unauthorized();
        return user;
    }

    private static String sha256(String code) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(code.getBytes(StandardCharsets.US_ASCII));
            return HexFormat.of().formatHex(hash);
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 unavailable", error);
        }
    }
}
