package github.partysync.account;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserAccountRepository extends JpaRepository<UserAccount, Long> {
    /** 정규화된 로그인 ID로 계정을 조회한다. */
    Optional<UserAccount> findByLoginId(String loginId);

    // 비밀번호 검증과 로그인 세션 발급을 계정 단위로 직렬화한다.
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select u from UserAccount u where u.loginId=:loginId")
    Optional<UserAccount> findForAuthentication(String loginId);
}
