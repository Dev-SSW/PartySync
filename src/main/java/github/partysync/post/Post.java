package github.partysync.post;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import github.partysync.common.TimestampedEntity;
import github.partysync.group.Group;
import github.partysync.groupmember.GroupMember;
import github.partysync.category.GameCategory;

/**
 * 그룹 카테고리에 속하는 공략·정보 게시글
 * 작성자·카테고리의 그룹 일치는 DB 복합 외래키가 보장
 */
@Getter
@Entity
@org.hibernate.annotations.DynamicUpdate
@Table(name = "post")
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Post extends TimestampedEntity {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "group_id", nullable = false)
    private Group group;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "game_category_id", nullable = false)
    private GameCategory gameCategory;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "author_id", nullable = false)
    private GroupMember author;

    @NotBlank
    @Size(max = 200)
    @Column(nullable = false, length = 200)
    private String title;

    @Column(columnDefinition = "text")
    private String content;

    @Column(nullable = false)
    private boolean pinned;

    @Column(nullable = false)
    private long editRevision;

    @Column(nullable = false, length = 16)
    private String contentFormat = "PLAIN";

    public void setPinned(boolean pinned) { this.pinned = pinned; }
    public void setContentFormat(String format) { this.contentFormat = format; }

    public Post(Group group, GameCategory gameCategory, GroupMember author, String title, String content) {
        this.group = java.util.Objects.requireNonNull(group);
        this.gameCategory = java.util.Objects.requireNonNull(gameCategory);
        this.author = java.util.Objects.requireNonNull(author);
        this.title = title;
        this.content = content;
    }

    /** 작성자·그룹·생성 시각을 유지하며 본문과 분류를 수정한다. */
    public void update(GameCategory category, String title, String content, String format) {
        if (gameCategory.getId().equals(category.getId()) && this.title.equals(title)
            && java.util.Objects.equals(this.content, content) && contentFormat.equals(format)) return;
        this.gameCategory = java.util.Objects.requireNonNull(category);
        this.title = title;
        this.content = content;
        this.contentFormat = format;
        editRevision++;
    }
}
