package github.partysync.notification;
import java.util.Map;
import github.partysync.groupmember.auth.MemberPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
@RestController
@RequestMapping("/api/members/me/notifications")
public class NotificationController {
 private final InAppNotifications notifications;
 public NotificationController(InAppNotifications notifications) { this.notifications=notifications; }
 @GetMapping public InAppNotifications.Page list(@AuthenticationPrincipal MemberPrincipal p,@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size,@RequestParam(defaultValue="false") boolean unreadOnly) { return notifications.list(p,page,size,unreadOnly); }
 @GetMapping("/unread-count") public Map<String,Long> unread(@AuthenticationPrincipal MemberPrincipal p) { return Map.of("count",notifications.unread(p)); }
 @PatchMapping("/{id}/read") public ResponseEntity<Void> read(@AuthenticationPrincipal MemberPrincipal p,@PathVariable long id,
      @RequestParam(required=false) @jakarta.validation.constraints.Positive Integer eventCount) { notifications.read(p,id,eventCount); return ResponseEntity.noContent().build(); }
 @PatchMapping("/read-all") public ResponseEntity<Void> readAll(@AuthenticationPrincipal MemberPrincipal p) { notifications.readAll(p); return ResponseEntity.noContent().build(); }
}
