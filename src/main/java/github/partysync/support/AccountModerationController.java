package github.partysync.support;

import github.partysync.account.AccountPrincipal;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/service")
public class AccountModerationController {
    private final AccountModeration moderation;
    public AccountModerationController(AccountModeration moderation){this.moderation=moderation;}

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
