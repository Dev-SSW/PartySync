package github.partysync.post;

import java.time.LocalDateTime;
import java.util.List;
import github.partysync.common.ApiException;
import github.partysync.group.GroupService;
import github.partysync.groupmember.*;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class PostCommentService {
    private final github.partysync.notification.InAppNotifications inbox;
    private final GroupService groups;
    private final GroupMemberRepository members;
    private final PostRepository posts;
    private final PostCommentRepository comments;
    public PostCommentService(GroupService groups, GroupMemberRepository members, PostRepository posts, PostCommentRepository comments, github.partysync.notification.InAppNotifications inbox) {
        this.inbox=inbox;
        this.groups=groups; this.members=members; this.posts=posts; this.comments=comments;
    }
    public record Item(Long commentId, Long postId, Long authorId, String authorNickname, String content, LocalDateTime createdAt, LocalDateTime updatedAt, Long parentCommentId, boolean deleted) {
        static Item from(PostComment value) { return new Item(value.getId(), value.getPost().getId(), value.isDeleted() ? null : value.getAuthor().getId(), value.isDeleted() ? "삭제된 댓글" : value.getAuthor().getNickname(), value.getContent(), value.getCreatedAt(), value.getUpdatedAt(), value.getParentCommentId(), value.isDeleted()); }
    }
    public record Page(List<Item> content, long totalElements, boolean hasNext, long nextAfter) { }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(Long groupId, Long postId, MemberPrincipal principal, long after, int size) {
        groups.requireGroupMember(groupId, principal); requirePost(groupId, postId);
        if (after < 0 || size < 1 || size > 50) throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "댓글 조회 범위를 확인해 주세요.");
        var values = comments.list(groupId, postId, after, PageRequest.of(0, size + 1));
        var page = values.stream().limit(size).map(Item::from).toList();
        return new Page(page, comments.countByPostId(postId), values.size() > size, page.isEmpty() ? after : page.getLast().commentId());
    }
    @Transactional
    public Item create(Long groupId, Long postId, MemberPrincipal principal, String content, Long parentCommentId) {
        groups.requireGroupMember(groupId, principal);
        var actor = actor(groupId, principal);
        var post = requirePost(groupId, postId);
        PostComment parent = null;
        if (parentCommentId != null) {
            parent = comments.findByIdAndPostIdAndGroupId(parentCommentId, postId, groupId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "COMMENT_NOT_FOUND", "원본 댓글을 찾을 수 없습니다."));
            if (parent.getParentCommentId() != null || parent.isDeleted())
                throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REPLY", "삭제된 댓글이나 답글에는 답글을 남길 수 없습니다.");
        }
        var saved=comments.saveAndFlush(new PostComment(post, actor, content, parentCommentId));
        if (parent == null)
            inbox.emit(principal,"COMMENT","새 댓글",actor.getNickname()+"님이 내 게시글에 댓글을 남겼어요.",postId,saved.getId(),null,post.getAuthor().getId(),"comment:"+saved.getId());
        else
            inbox.emit(principal,"COMMENT","새 답글",actor.getNickname()+"님이 내 댓글에 답글을 남겼어요.",postId,saved.getId(),null,parent.getAuthor().getId(),"comment:"+saved.getId());
        return Item.from(saved);
    }
    @Transactional
    public void delete(Long groupId, Long postId, Long id, MemberPrincipal principal) {
        groups.requireGroupMember(groupId, principal);
        var actor = actor(groupId, principal); requirePost(groupId, postId);
        var value = comments.findByIdAndPostIdAndGroupId(id, postId, groupId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "COMMENT_NOT_FOUND", "댓글을 찾을 수 없습니다."));
        if (!value.getAuthor().getId().equals(actor.getId()) && actor.getRole() != GroupRole.OWNER) throw forbidden();
        if (value.isDeleted()) return;
        if (value.getParentCommentId() != null) {
            var parent = comments.findByIdAndPostIdAndGroupId(value.getParentCommentId(), postId, groupId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "COMMENT_NOT_FOUND", "원본 댓글을 찾을 수 없습니다."));
            comments.delete(value);
            comments.flush();
            if (parent.isDeleted() && !comments.existsByParentCommentId(parent.getId())) comments.delete(parent);
        } else if (comments.existsByParentCommentId(id)) value.redact();
        else comments.delete(value);
        comments.flush();
    }
    private GroupMember actor(Long groupId, MemberPrincipal principal) {
        var actor = members.findForAvailabilityUpdate(principal.groupMemberId()).orElseThrow(this::forbidden);
        if (!actor.isActive() || !actor.getGroup().getId().equals(groupId)) throw forbidden();
        return actor;
    }
    private Post requirePost(Long groupId, Long postId) {
        return posts.findDetails(postId, groupId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "POST_NOT_FOUND", "게시글을 찾을 수 없습니다."));
    }
    private ApiException forbidden() { return new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "접근 권한이 없습니다."); }
}
