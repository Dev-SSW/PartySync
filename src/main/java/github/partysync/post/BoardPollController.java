package github.partysync.post;

import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/groups/{groupId}/posts/{postId}/poll")
public class BoardPollController {
    private final BoardPollService polls;
    public BoardPollController(BoardPollService polls) { this.polls=polls; }

    @GetMapping
    public BoardPollService.Detail get(@PathVariable long groupId,@PathVariable long postId,
            @AuthenticationPrincipal MemberPrincipal actor) {
        return polls.get(groupId,postId,actor);
    }

    @org.springframework.web.bind.annotation.PatchMapping("/close")
    public BoardPollService.Detail close(@PathVariable long groupId,@PathVariable long postId,
            @AuthenticationPrincipal MemberPrincipal actor) {
        return polls.close(groupId,postId,actor);
    }

    @PutMapping("/my-vote")
    public BoardPollService.Detail vote(@PathVariable long groupId,@PathVariable long postId,
            @AuthenticationPrincipal MemberPrincipal actor,
            @Valid @RequestBody BoardPollService.Vote request) {
        return polls.vote(groupId,postId,actor,request);
    }
}
