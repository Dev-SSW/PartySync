package github.partysync.groupmember;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import github.partysync.group.Group;
import java.time.LocalDateTime;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

/**
 * 특정 그룹에 참여한 멤버
 * 닉네임은 그룹 안에서 고유하며 인증 토큰은 원문 대신 해시만 저장
 */
@Getter
@Entity
@Table(name = "group_member", uniqueConstraints = {
        @UniqueConstraint(name = "uk_member_token_hash", columnNames = "access_token_hash"),
        @UniqueConstraint(name = "uk_member_id_group", columnNames = {"id", "group_id"})})
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@EntityListeners(AuditingEntityListener.class)
public class GroupMember {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "group_id", nullable = false)
    private Group group;

    @NotBlank
    @Size(max = 50)
    @Column(nullable = false, length = 50)
    private String nickname;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private GroupRole role;

    @Size(max = 255)
    @Column(name = "access_token_hash", length = 255)
    private String accessTokenHash;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id")
    private github.partysync.account.UserAccount user;

    /** 기존 멤버 ID·권한·일정을 유지하며 비회원 인증을 계정 인증으로 전환한다. */
    public void claim(github.partysync.account.UserAccount account) {
        if (user != null) throw new IllegalStateException("Membership already linked");
        user = java.util.Objects.requireNonNull(account);
        accessTokenHash = null;
    }

    @Column(name="terms_accepted_version",length=40)
    private String termsAcceptedVersion;
    @Column(name="age_declared_at")
    private java.time.Instant ageDeclaredAt;
    public void confirmPolicy(String version,java.time.Instant now){termsAcceptedVersion=version;ageDeclaredAt=now;}
    @Column(name="last_user_activity_at")
    private java.time.Instant lastUserActivityAt;
    public void touchActivity(java.time.Instant when){lastUserActivityAt=when;}

    @Column(nullable = false)
    private boolean active = true;

    /** 게시글의 작성자 참조만 남기고 개인 정보와 인증 수단을 정리한다. */
    public void deactivate() {
        active = false;
        nickname = "탈퇴한 사용자";
        user = null;
        accessTokenHash = null;
        termsAcceptedVersion = null;
        ageDeclaredAt = null;
        lastUserActivityAt = null;
    }

    @CreatedDate
    @Column(name = "joined_at", nullable = false, updatable = false)
    private LocalDateTime joinedAt;

    public void rename(String nickname) { this.nickname = nickname; }
    public void assignRole(GroupRole next) { this.role = java.util.Objects.requireNonNull(next); }

    public GroupMember(Group group, String nickname, GroupRole role, String accessTokenHash) {
        this.group = java.util.Objects.requireNonNull(group);
        this.nickname = nickname;
        this.role = java.util.Objects.requireNonNull(role);
        this.accessTokenHash = accessTokenHash;
    }
}
