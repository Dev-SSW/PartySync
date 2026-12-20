package github.partysync.discord;

import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/groups/{groupId}/discord")
public class DiscordController {
    private final DiscordSettings settings;
    public DiscordController(DiscordSettings settings){this.settings=settings;}
    @GetMapping public DiscordSettings.View get(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal member){
        return settings.get(groupId,member);
    }
    @PutMapping public DiscordSettings.View update(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal member,
                                                   @RequestBody DiscordSettings.Update request){
        return settings.update(groupId,member,request);
    }
    @DeleteMapping public ResponseEntity<Void> disconnect(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal member){
        settings.disconnect(groupId,member);return ResponseEntity.noContent().build();
    }
    @PostMapping("/test") public DiscordSettings.View test(@PathVariable long groupId,@AuthenticationPrincipal MemberPrincipal member){
        return settings.test(groupId,member);
    }
}
