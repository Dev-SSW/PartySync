package github.partysync.chat;

import github.partysync.groupmember.auth.MemberPrincipal;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.net.URI;

@RestController
@RequestMapping("/api/groups/{groupId}/chat")
public class PartyChatController {
    private final PartyChatService chats;
    public PartyChatController(PartyChatService chats) { this.chats=chats; }

    @GetMapping("/messages")
    public PartyChatService.Page messages(
            @PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal actor,
            @RequestParam(required=false) Long before,@RequestParam(required=false) Long after,
            @RequestParam(defaultValue="50") int size) {
        return chats.list(groupId,actor,before,after,size);
    }

    @PostMapping("/messages/state")
    public java.util.List<PartyChatService.MessageState> messageState(@PathVariable long groupId,
            @AuthenticationPrincipal MemberPrincipal actor, @Valid @RequestBody PartyChatService.StateRequest request) {
        return chats.messageState(groupId,actor,request);
    }

    @PostMapping("/messages")
    public ResponseEntity<PartyChatService.Message> send(
            @PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal actor,
            @Valid @RequestBody PartyChatService.Send request) {
        var message=chats.send(groupId,actor,request);
        return ResponseEntity.created(URI.create("/api/groups/"+groupId+"/chat/messages/"+message.messageId()))
            .body(message);
    }

    @GetMapping("/unread-count")
    public PartyChatService.Unread unread(
            @PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal actor) {
        return chats.unread(groupId,actor);
    }

    @PutMapping("/read")
    public ResponseEntity<Void> read(
            @PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal actor,
            @Valid @RequestBody PartyChatService.Read request) {
        chats.markRead(groupId,actor,request);
        return ResponseEntity.noContent().build();
    }
}
