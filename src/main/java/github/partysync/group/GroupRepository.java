package github.partysync.group;

import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

/**
 * 그룹을 저장하고 초대 코드로 조회
 * 조회 실패 시의 HTTP 오류는 Service에서 결정
 */
public interface GroupRepository extends JpaRepository<Group, Long> {
    @org.springframework.data.jpa.repository.Query("select g.name from Group g where g.inviteCode=:code")
    Optional<String> findInviteName(@org.springframework.data.repository.query.Param("code") String code);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<Group> findByInviteCode(String inviteCode);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select g from Group g where g.id=:id")
    Optional<Group> findForUpdate(@org.springframework.data.repository.query.Param("id") Long id);
}
