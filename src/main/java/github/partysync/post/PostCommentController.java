package github.partysync.post;

import java.net.URI;
import github.partysync.common.TextInput;
import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/groups/{groupId}/posts/{postId}/comments")
public class PostCommentController {
    private final PostCommentService comments;
    public PostCommentController(PostCommentService comments) { this.comments = comments; }
    public record Input(@NotBlank @Size(max = 500) String content, @Positive Long parentCommentId) {
        public Input { content = TextInput.normalize(content); }
    }
    @GetMapping
    public PostCommentService.Page list(@PathVariable Long groupId, @PathVariable Long postId, @AuthenticationPrincipal MemberPrincipal principal, @RequestParam(defaultValue="0") long after, @RequestParam(defaultValue="30") int size) {
        return comments.list(groupId, postId, principal, after, size);
    }
    @PostMapping
    public ResponseEntity<PostCommentService.Item> create(@PathVariable Long groupId, @PathVariable Long postId, @AuthenticationPrincipal MemberPrincipal principal, @Valid @RequestBody Input input) {
        var value = comments.create(groupId, postId, principal, input.content(), input.parentCommentId());
        return ResponseEntity.created(URI.create("/api/groups/" + groupId + "/posts/" + postId + "/comments/" + value.commentId())).body(value);
    }
    @DeleteMapping("/{commentId}")
    public ResponseEntity<Void> delete(@PathVariable Long groupId, @PathVariable Long postId, @PathVariable Long commentId, @AuthenticationPrincipal MemberPrincipal principal) {
        comments.delete(groupId, postId, commentId, principal); return ResponseEntity.noContent().build();
    }
}
