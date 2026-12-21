package github.partysync.post;

import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;

public interface PostCommentRepository extends JpaRepository<PostComment, Long> {
    @Query("select c from PostComment c join fetch c.author where c.post.id=:postId and c.group.id=:groupId and c.id>:after order by c.id")
    List<PostComment> list(@Param("groupId") Long groupId, @Param("postId") Long postId, @Param("after") long after, Pageable limit);
    long countByPostId(Long postId);
    boolean existsByParentCommentId(Long parentCommentId);
    @Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<PostComment> findByIdAndPostIdAndGroupId(Long id, Long postId, Long groupId);
}
