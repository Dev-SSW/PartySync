package github.partysync.group;

import java.util.List;

import github.partysync.common.ApiException;
import github.partysync.common.DatabaseConstraints;
import github.partysync.groupmember.GroupMember;
import github.partysync.groupmember.GroupMemberRepository;
import github.partysync.groupmember.GroupRole;
import github.partysync.groupmember.MemberResponse;
import github.partysync.groupmember.auth.MemberPrincipal;
import github.partysync.groupmember.auth.MemberTokenService;
import github.partysync.groupmember.auth.SecureCodeGenerator;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 그룹 생성·참여의 원자성과 그룹 조회 권한을 보장
 * 난수 충돌은 새 트랜잭션에서 재시도
 */
@Service
public class GroupService {
    private static final int MAX_ATTEMPTS = 3;
    private final GroupRepository groups;
    private final MemberParticipationCleanup participation;
    private final github.partysync.category.GameCategoryRepository categories;
    private final GroupMemberRepository members;
    private final SecureCodeGenerator codes;
    private final MemberTokenService tokens;
    private final TransactionTemplate writes;
    private final PartyDeletionRepository deletion;
    private final jakarta.persistence.EntityManager entityManager;
    private final github.partysync.availability.WeeklyAvailabilityRepository weekly;
    private final github.partysync.availability.AvailabilityOverrideRepository overrides;
    private final github.partysync.account.MemberSessionRepository memberSessions;
    private final github.partysync.notification.PushSubscriptions pushSubscriptions;

    public GroupService(GroupRepository groups, GroupMemberRepository members, SecureCodeGenerator codes,
                        MemberTokenService tokens, PlatformTransactionManager transactionManager,
                        github.partysync.availability.WeeklyAvailabilityRepository weekly,
                        github.partysync.availability.AvailabilityOverrideRepository overrides,
                        github.partysync.account.MemberSessionRepository memberSessions,
                        github.partysync.notification.PushSubscriptions pushSubscriptions,
                        PartyDeletionRepository deletion, jakarta.persistence.EntityManager entityManager,
                        github.partysync.category.GameCategoryRepository categories,
                        MemberParticipationCleanup participation) {
        this.groups = groups;
        this.participation = participation;
        this.categories = categories;
        this.deletion = deletion;
        this.entityManager = entityManager;
        this.members = members;
        this.codes = codes;
        this.tokens = tokens;
        this.weekly = weekly;
        this.overrides = overrides;
        this.memberSessions = memberSessions;
        this.pushSubscriptions = pushSubscriptions;
        writes = new TransactionTemplate(transactionManager);
        // UNIQUE 위반으로 실패한 PostgreSQL 트랜잭션은 재사용할 수 없으므로 새 트랜잭션으로 재시도
        writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** 초대 코드를 보유한 사용자에게 파티명만 공개한다. 멤버 정보/인증 정보는 반환하지 않는다. */
    @Transactional(readOnly = true)
    public String previewInvite(String code) {
        return groups.findInviteName(code).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "INVITE_NOT_FOUND", "사용할 수 없는 초대 코드입니다."));
    }

    /**
     * 그룹과 OWNER를 함께 저장하고 커밋까지 성공한 뒤 최초 인증 토큰을 반환
     * 초대 코드·토큰 해시 충돌만 재시도하며 다른 저장 실패는 그대로 전파
     */
    public GroupResponses.Created create(GroupRequests.Create request) {
        for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            try {
                return writes.execute(status -> {
                    // flush로 현재 시도 안에서 제약조건 위반을 확인
                    // 이후 OWNER 저장 실패 시 그룹도 롤백된다.
                    Group group = groups.saveAndFlush(new Group(request.name(), request.description(), codes.generate()));
                    categories.saveAndFlush(new github.partysync.category.GameCategory(group, "공통", "모든 파티원이 이용하는 기본 게시판"));
                    var token = tokens.issue();
                    GroupMember owner = members.saveAndFlush(new GroupMember(
                            group, request.ownerNickname(), GroupRole.OWNER, token.hash()));
                    return new GroupResponses.Created(GroupResponses.Details.from(group, 1),
                            group.getInviteCode(), MemberResponse.from(owner), token.raw());
                });
            // execute 밖에서 잡으므로 실패한 트랜잭션의 롤백이 끝난 뒤 다음 시도를 시작
            } catch (DataIntegrityViolationException conflict) {
                if (!DatabaseConstraints.isViolation(conflict, "uk_groups_invite_code")
                        && !DatabaseConstraints.isViolation(conflict, "uk_member_token_hash")) {
                    throw conflict;
                }
            }
        }
        throw generationFailed();
    }

    /**
     * 초대 코드로 MEMBER를 등록
     * 사전 닉네임 검사 이후의 경쟁 상태는 DB UNIQUE로 방어
     */
    public GroupResponses.Joined joinGuest(GroupRequests.GuestJoin request) {
        github.partysync.support.ServicePolicyRules.requireAcceptance(request.ageConfirmed(),request.termsAgreed());
        return join(new GroupRequests.Join(request.inviteCode(),request.nickname()),true);
    }
    public GroupResponses.Joined join(GroupRequests.Join request) { return join(request,false); }
    private GroupResponses.Joined join(GroupRequests.Join request,boolean guestAccepted) {
        for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            try {
                return writes.execute(status -> {
                    Group group = groups.findByInviteCode(request.inviteCode()).orElseThrow(() ->
                            new ApiException(HttpStatus.NOT_FOUND, "INVITE_NOT_FOUND", "유효한 초대 코드를 찾을 수 없습니다."));
                    // 빠른 안내용 사전 검사
                    // 동시 요청의 최종 중복 방지는 DB UNIQUE가 담당
                    if (members.existsByGroupIdAndNickname(group.getId(), request.nickname())) {
                        throw nicknameConflict();
                    }
                    var token = tokens.issue();
                    GroupMember member = new GroupMember(group, request.nickname(), GroupRole.MEMBER, token.hash());
                    if(guestAccepted) {
                        java.time.Instant joinedAt=java.time.Instant.now();
                        member.confirmPolicy(github.partysync.support.ServicePolicyRules.VERSION,joinedAt);
                        member.touchActivity(joinedAt);
                    }
                    members.saveAndFlush(member);
                    return new GroupResponses.Joined(
                            GroupResponses.Details.from(group, members.countByGroupId(group.getId())),
                            MemberResponse.from(member), token.raw());
                });
            } catch (DataIntegrityViolationException conflict) {
                if (DatabaseConstraints.isViolation(conflict, "uk_member_group_nickname")) {
                    throw nicknameConflict();
                }
                if (!DatabaseConstraints.isViolation(conflict, "uk_member_token_hash")) {
                    throw conflict;
                }
            }
        }
        throw generationFailed();
    }

    /**
     * 그룹 소속을 확인한 뒤 저장 컬럼 대신 COUNT로 현재 인원 수를 계산
     */
    @Transactional(readOnly = true)
    public GroupResponses.Details get(Long groupId, MemberPrincipal principal) {
        Group group = requireGroupMember(groupId, principal);
        return GroupResponses.Details.from(group, members.countByGroupId(groupId));
    }

    /**
     * 그룹 소속 확인 후 멤버를 ID 오름차순으로 조회하고 공개 정보만 응답
     */
    @Transactional(readOnly = true)
    public List<MemberResponse> listMembers(Long groupId, MemberPrincipal principal) {
        requireGroupMember(groupId, principal);
        return members.findAllByGroupIdOrderByIdAsc(groupId).stream().map(MemberResponse::from).toList();
    }

    /**
     * 같은 그룹의 OWNER에게만 초대 코드를 공개
     * 다른 그룹의 OWNER는 접근할 수 없음
     */
    @Transactional(readOnly = true)
    public GroupResponses.Invite invite(Long groupId, MemberPrincipal principal) {
        Group group = requireGroupMember(groupId, principal);
        if (principal.role() != GroupRole.OWNER) {
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "접근 권한이 없습니다.");
        }
        return new GroupResponses.Invite(group.getId(), group.getInviteCode());
    }

    /**
     * 그룹이 없으면 404, 다른 그룹 소속이면 403을 반환
     * 토큰 인증은 필터에서 먼저 완료됨
     */
    @Transactional(readOnly = true)
    public Group requireGroupMember(Long groupId, MemberPrincipal principal) {
        Group group = (org.springframework.transaction.support.TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ? groups.findById(groupId) : groups.findForUpdate(groupId)).orElseThrow(() ->
                new ApiException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "그룹을 찾을 수 없습니다."));
        if (principal == null || !groupId.equals(principal.groupId())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "접근 권한이 없습니다.");
        }
        if (!org.springframework.transaction.support.TransactionSynchronizationManager.isCurrentTransactionReadOnly())
            requireActiveMember(groupId, principal);
        return group;
    }

    /** Call in the write transaction so leadership changes serialize with the action. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public GroupRole requireCurrentRole(Long groupId, MemberPrincipal principal) {
        requireGroupMember(groupId, principal);
        return members.findActiveRole(groupId, principal.groupMemberId()).orElseThrow(() ->
            new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "유효한 파티 멤버가 아닙니다."));
    }

    /** 같은 그룹의 OWNER만 강퇴할 수 있으며 게시글 외의 참여 정보를 정리한다. */
    @Transactional
    public void removeMember(Long groupId, Long memberId, MemberPrincipal principal) {
        requireGroupMember(groupId, principal);
        GroupMember actor = members.findForAvailabilityUpdate(principal.groupMemberId()).orElseThrow();
        if (!actor.isActive() || !actor.getGroup().getId().equals(groupId) || actor.getRole() != GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Owner required");
        GroupMember target = members.findForAvailabilityUpdate(memberId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "MEMBER_NOT_FOUND", "Member missing"));
        if (!target.getGroup().getId().equals(groupId) || target.getId().equals(actor.getId()) || target.getRole() == GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Cannot remove member");
        participation.captureDue(groupId);
        target.deactivate();
        // 일정 삭제가 영속성 컨텍스트를 비우기 전에 익명화와 연결 해제를 저장한다.
        members.flush();
        participation.deleteMemberParticipation(memberId);
        pushSubscriptions.removeMember(memberId);
        memberSessions.deleteForMember(memberId);
        weekly.deleteForMember(memberId);
        overrides.deleteForMember(memberId);
        overrides.deleteRevisionsForMember(memberId);
    }

    /** Active owners must hand off leadership before leaving; uses the shared group row lock. */
    @Transactional
    public void leave(Long groupId, MemberPrincipal principal) {
        requireGroupMember(groupId, principal);
        GroupMember actor = members.findForAvailabilityUpdate(principal.groupMemberId())
            .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "유효한 멤버가 아닙니다."));
        if (!actor.isActive() || !actor.getGroup().getId().equals(groupId))
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "유효한 파티 멤버가 아닙니다.");
        if (actor.getRole() == GroupRole.OWNER)
            throw new ApiException(HttpStatus.CONFLICT, "OWNER_TRANSFER_REQUIRED", "파티장 권한을 위임하거나 파티를 삭제한 뒤 탈퇴할 수 있습니다.");
        deactivateMember(actor);
    }

    /** Demote and promote atomically; ordering also meets the unique active-owner index. */
    @Transactional
    public void transferOwner(Long groupId, Long nextOwnerId, MemberPrincipal principal) {
        requireGroupMember(groupId, principal);
        GroupMember actor = members.findForAvailabilityUpdate(principal.groupMemberId())
            .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "파티장만 위임할 수 있습니다."));
        if (!actor.isActive() || !actor.getGroup().getId().equals(groupId) ||
            actor.getRole() != GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "파티장만 위임할 수 있습니다.");
        GroupMember next = members.findForAvailabilityUpdate(nextOwnerId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "MEMBER_NOT_FOUND", "대상 멤버가 없습니다."));
        if (!next.isActive() || !next.getGroup().getId().equals(groupId) ||
            next.getId().equals(actor.getId()) || next.getRole() != GroupRole.MEMBER)
            throw new ApiException(HttpStatus.CONFLICT, "OWNER_TARGET_INVALID", "같은 파티의 활성 멤버를 선택해 주세요.");
        actor.assignRole(GroupRole.MEMBER);
        members.flush();
        next.assignRole(GroupRole.OWNER);
        members.flush();
    }

    private void deactivateMember(GroupMember member) {
        Long id = member.getId();
        participation.captureDue(member.getGroup().getId());
        member.deactivate();
        members.flush();
        participation.deleteMemberParticipation(id);
        pushSubscriptions.removeMember(id);
        memberSessions.deleteForMember(id);
        weekly.deleteForMember(id);
        overrides.deleteForMember(id);
        overrides.deleteRevisionsForMember(id);
    }

    /** Expire a guest only after locking the group and rechecking the inactivity boundary. */
    @Transactional
    public boolean purgeInactiveGuest(Long groupId,Long memberId,java.time.Instant cutoff) {
        if(groups.findForUpdate(groupId).isEmpty())return false;
        GroupMember member=members.findForAvailabilityUpdate(memberId).orElse(null);
        if(member==null||!member.isActive()||member.getRole()!=GroupRole.MEMBER
           ||member.getUser()!=null||!groupId.equals(member.getGroup().getId())
           ||member.getLastUserActivityAt()==null
           ||!member.getLastUserActivityAt().isBefore(cutoff))return false;
        deactivateMember(member);
        return true;
    }

    /** 인증된 멤버의 그룹과 초대 코드가 일치하는지 확인한다. */
    @Transactional(readOnly = true)
    public boolean matchesInvite(Long groupId, MemberPrincipal principal, String code) {
        return requireGroupMember(groupId, principal).getInviteCode().equals(code);
    }

    /** Group first, then member: same order as kick, delete and content writes. */
    public MemberResponse.Me rename(MemberPrincipal principal, GroupRequests.Nickname request) {
        try {
            return writes.execute(status -> {
                requireGroupMember(principal.groupId(), principal);
                var member = requireActiveMember(principal.groupId(), principal);
                if (!member.getNickname().equals(request.nickname())) {
                    if (members.existsByGroupIdAndNickname(principal.groupId(), request.nickname())) throw nicknameConflict();
                    member.rename(request.nickname());
                    members.flush();
                }
                return new MemberResponse.Me(member.getId(), member.getGroup().getId(), member.getNickname(), member.getRole());
            });
        } catch (DataIntegrityViolationException conflict) {
            if (DatabaseConstraints.isViolation(conflict, "uk_member_group_nickname")) throw nicknameConflict();
            throw conflict;
        }
    }

    @Transactional
    public GroupResponses.Details update(Long groupId, MemberPrincipal principal, GroupRequests.Update request) {
        var group = requireGroupMember(groupId, principal);
        requireOwner(groupId, principal);
        if (!group.getName().equals(request.name()) || !java.util.Objects.equals(group.getDescription(), request.description())) {
            group.update(request.name(), request.description());
            groups.flush();
        }
        return GroupResponses.Details.from(group, members.countByGroupId(groupId));
    }

    @Transactional
    public void delete(Long groupId, MemberPrincipal principal, GroupRequests.Delete request) {
        var group = requireGroupMember(groupId, principal);
        requireOwner(groupId, principal);
        if (!group.getName().equals(request.confirmationName()))
            throw new ApiException(HttpStatus.BAD_REQUEST, "PARTY_NAME_MISMATCH", "현재 파티 이름을 정확히 입력해 주세요.");
        // Includes inactive authors. Existing schedule/claim/push writers must finish first.
        members.findAllForDeletion(groupId);
        entityManager.flush();
        deletion.deleteContents(groupId);
        entityManager.clear();
    }

    private GroupMember requireActiveMember(Long groupId, MemberPrincipal principal) {
        return members.findById(principal.groupMemberId())
            .filter(m -> m.isActive() && m.getGroup().getId().equals(groupId))
            .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "유효한 파티 멤버가 아닙니다."));
    }
    private void requireOwner(Long groupId, MemberPrincipal principal) {
        if (requireActiveMember(groupId, principal).getRole() != GroupRole.OWNER)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "파티장만 변경할 수 있습니다.");
    }

    private ApiException nicknameConflict() {
        return new ApiException(HttpStatus.CONFLICT, "NICKNAME_CONFLICT", "그룹에서 이미 사용 중인 닉네임입니다.");
    }

    private ApiException generationFailed() {
        return new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "GENERATION_FAILED", "요청 처리 중 오류가 발생했습니다.");
    }
}
