package github.partysync.support;

import github.partysync.account.AccountPrincipal;
import github.partysync.account.AccountDeletionService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/service")
public class AccountModerationController {
    private final AccountModeration moderation;
    private final AccountDeletionService deletion;
    public AccountModerationController(AccountModeration moderation, AccountDeletionService deletion){
        this.moderation=moderation; this.deletion=deletion;
    }

    record Withdrawal(@NotBlank @Pattern(regexp="[a-z0-9][a-z0-9_]{3,31}") String loginId,
        @NotBlank @Size(min=10,max=500) String reason, @AssertTrue boolean identityVerified,
        @AssertTrue boolean confirmed) {}

    @PostMapping("/admin/members/{userId}/withdrawal")
    public ResponseEntity<Void> withdraw(@AuthenticationPrincipal Object principal, @PathVariable long userId,
                                         @Valid @RequestBody Withdrawal request) {
        deletion.deleteByAdministrator(principal,userId,request.loginId(),request.reason(),
            request.identityVerified(),request.confirmed());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/restrictions/me")
    public Map<String,Object> mine(@AuthenticationPrincipal AccountPrincipal principal){
        AccountModeration.Restriction r=moderation.mine(principal);
        return r==null?Map.of("restricted",false):Map.of("restricted",true,"restriction",r);
    }
    @PostMapping("/restrictions/appeal")
    public ResponseEntity<Map<String,Long>> appeal(@AuthenticationPrincipal AccountPrincipal principal,
                    @Valid @RequestBody AccountModeration.AppealInput request){
        return ResponseEntity.status(201).body(Map.of("ticketId",moderation.appeal(principal,request)));
    }
    @GetMapping("/admin/members")
    public List<AccountModeration.Member> members(@AuthenticationPrincipal Object principal,
                      @RequestParam(defaultValue="") String query,
                      @RequestParam(defaultValue="ALL") String status){
        return moderation.members(principal,query,status);
    }
    @GetMapping("/admin/members/{userId}/restrictions")
    public List<AccountModeration.Restriction> history(@AuthenticationPrincipal Object principal,
                      @PathVariable long userId){return moderation.history(principal,userId);}
    @PostMapping("/admin/members/{userId}/restrictions")
    public ResponseEntity<AccountModeration.Restriction> restrict(@AuthenticationPrincipal Object principal,
                      @PathVariable long userId,@Valid @RequestBody AccountModeration.RestrictionInput request){
        return ResponseEntity.status(201).body(moderation.restrict(principal,userId,request));
    }
    @PostMapping("/admin/restrictions/{restrictionId}/lift")
    public AccountModeration.Restriction lift(@AuthenticationPrincipal Object principal,
                    @PathVariable long restrictionId,@Valid @RequestBody AccountModeration.LiftInput request){
        return moderation.lift(principal,restrictionId,request);
    }
    @GetMapping("/admin/appeals")
    public List<AccountModeration.Appeal> appeals(@AuthenticationPrincipal Object principal){
        return moderation.appeals(principal);
    }
    @GetMapping("/admin/appeals/page")
    public ServiceDesk.AdminPage<AccountModeration.Appeal> appealPage(@AuthenticationPrincipal Object principal,
        @RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="50") int size,
        @RequestParam(defaultValue="false") boolean pendingOnly){
        return moderation.appealPage(principal,page,size,pendingOnly);
    }
    @PostMapping("/admin/appeals/{ticketId}/decision")
    public AccountModeration.Appeal decide(@AuthenticationPrincipal Object principal,
                 @PathVariable long ticketId,@Valid @RequestBody AccountModeration.Decision request){
        return moderation.decide(principal,ticketId,request);
    }
}
