package github.partysync.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/** Authenticated issue/reissue and public recovery without email or phone numbers. */
@RestController
public class RecoveryCodeController {
    private final RecoveryCodeService recovery;
    private final AuthRateLimiter limiter;
    private final RememberLoginController remember;
    public RecoveryCodeController(RecoveryCodeService recovery, AuthRateLimiter limiter, RememberLoginController remember) {
        this.recovery = recovery; this.limiter = limiter; this.remember = remember;
    }
    public record IssueRequest(@NotBlank String password) {
        @Override public String toString() { return "IssueRequest[REDACTED]"; }
    }
    public record ResetRequest(@NotBlank String loginId, @NotBlank String code,
                               @NotBlank String newPassword) {
        @Override public String toString() { return "ResetRequest[REDACTED]"; }
    }
    @GetMapping("/api/account/recovery-codes")
    public ResponseEntity<RecoveryCodeService.Status> status(@AuthenticationPrincipal AccountPrincipal principal) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(recovery.status(principal));
    }
    @PostMapping("/api/account/recovery-codes")
    public ResponseEntity<RecoveryCodeService.Issued> issue(@AuthenticationPrincipal AccountPrincipal principal,
            @Valid @RequestBody IssueRequest request, HttpServletRequest http) {
        RememberLoginController.protect(http);
        if (principal == null) throw AccountService.unauthorized();
        limiter.check(http.getRemoteAddr(), "recovery-issue:" + principal.userId());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(recovery.issue(principal, request.password()));
    }
    @PostMapping("/api/auth/recovery/reset")
    public ResponseEntity<Void> reset(@Valid @RequestBody ResetRequest request, HttpServletRequest http, HttpServletResponse response) {
        RememberLoginController.protect(http);
        limiter.check(http.getRemoteAddr(), "recovery-reset:" + AccountInput.loginId(request.loginId()));
        recovery.reset(request.loginId(), request.code(), request.newPassword());
        remember.cookie(response, "", false, null);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
}
