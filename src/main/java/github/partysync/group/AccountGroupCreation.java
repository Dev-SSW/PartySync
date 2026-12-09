package github.partysync.group;

import github.partysync.account.*;
import github.partysync.category.*;
import github.partysync.common.*;
import github.partysync.groupmember.*;
import github.partysync.groupmember.auth.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.*;
import org.springframework.transaction.support.TransactionTemplate;

/** Group, account-backed owner and short-lived child member token are committed atomically. */
@Service
public class AccountGroupCreation {
    private final GroupRepository groups;
    private final GameCategoryRepository categories;
    private final GroupMemberRepository members;
    private final SecureCodeGenerator codes;
    private final AccountService accounts;
    private final TransactionTemplate writes;

    public AccountGroupCreation(GroupRepository groups,GameCategoryRepository categories,
                                GroupMemberRepository members,SecureCodeGenerator codes,
                                AccountService accounts,PlatformTransactionManager tx) {
        this.groups=groups;this.categories=categories;this.members=members;this.codes=codes;this.accounts=accounts;
        this.writes=new TransactionTemplate(tx);
        this.writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }
    public GroupResponses.Created create(AccountPrincipal principal, GroupRequests.Create request) {
        if(principal==null) throw new ApiException(HttpStatus.UNAUTHORIZED,"UNAUTHORIZED","계정 로그인이 필요합니다.");
        for(int attempt=0;attempt<3;attempt++) {
            try {
                return writes.execute(status->{
                    var user=accounts.accountForNewGroup(principal); // lock session before group rows
                    var group=groups.saveAndFlush(new Group(request.name(),request.description(),codes.generate()));
                    categories.saveAndFlush(new GameCategory(group,"공통","모든 파티원이 이용하는 기본 게시판"));
                    var owner=new GroupMember(group,request.ownerNickname(),GroupRole.OWNER,null);
                    owner.claim(user);
                    members.saveAndFlush(owner);
                    var session=accounts.issueNewOwner(principal,owner);
                    return new GroupResponses.Created(GroupResponses.Details.from(group,1),
                        group.getInviteCode(),MemberResponse.from(owner),session.memberAccessToken(),session.expiresAt());
                });
            } catch (DataIntegrityViolationException collision) {
                if(!DatabaseConstraints.isViolation(collision,"uk_groups_invite_code")
                   && !DatabaseConstraints.isViolation(collision,"uk_member_session_token")) throw collision;
            }
        }
        throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR,"GENERATION_FAILED","파티 생성에 실패했습니다.");
    }
}
