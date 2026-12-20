package github.partysync.post;

import github.partysync.common.TimestampedEntity;
import github.partysync.group.Group;
import github.partysync.groupmember.GroupMember;
import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "post_comment")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PostComment extends TimestampedEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "group_id", nullable = false) private Group group;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "post_id", nullable = false) private Post post;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "author_id", nullable = false) private GroupMember author;
    @Column(nullable = false, length = 500) private String content;
    @Column(name = "parent_comment_id") private Long parentCommentId;
    @Column(nullable = false) private boolean deleted;
    public PostComment(Post post, GroupMember author, String content) { this(post, author, content, null); }
    public PostComment(Post post, GroupMember author, String content, Long parentCommentId) {
        this.parentCommentId = parentCommentId;
        this.group = post.getGroup(); this.post = post; this.author = author; this.content = content;
    }
    public void redact() { deleted = true; content = "삭제된 댓글입니다."; }
}
