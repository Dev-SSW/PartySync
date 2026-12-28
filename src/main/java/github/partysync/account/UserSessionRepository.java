package github.partysync.account;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.*;

public interface UserSessionRepository extends JpaRepository<UserSession, Long> {
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update UserSession s set s.revokedAt=:now where s.user.id=:userId and s.revokedAt is null")
    int revokeAccount(Long userId, Instant now);

    /** 유효한 계정 세션의 공개 인증 정보만 조회한다. */
    @Query("select new github.partysync.account.AccountPrincipal(s.user.id, s.id, s.user.loginId) from UserSession s where s.tokenHash=:hash and s.revokedAt is null and s.expiresAt>:now")
    Optional<AccountPrincipal> authenticate(String hash, Instant now);

    /** 발급·연결·로그아웃을 세션 행 기준으로 직렬화한다. 계정 행까지 함께 잠그지 않아 비밀번호 변경과 잠금 순서가 역전되지 않는다. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from UserSession s where s.id=:id")
    Optional<UserSession> findLocked(Long id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from UserSession s where s.user.id=:userId order by s.id")
    List<UserSession> findAllLockedForAccount(Long userId);
}
