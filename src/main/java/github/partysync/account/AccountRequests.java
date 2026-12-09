package github.partysync.account;

import jakarta.validation.constraints.*;

public final class AccountRequests {
    private AccountRequests() { }
    public record Credentials(@NotNull @Pattern(regexp = "[a-z0-9][a-z0-9_]{3,31}") String loginId,
                              @NotNull @Size(min = 12, max = 72) String password) {
        public Credentials { loginId = AccountInput.loginId(loginId); }
        @Override public String toString() { return "Credentials[REDACTED]"; }
    }
    public record Signup(@NotNull @Pattern(regexp="[a-z0-9][a-z0-9_]{3,31}") String loginId,
                         @NotNull @Size(min=12,max=72) String password,
                         @NotNull Boolean ageConfirmed,@NotNull Boolean termsAgreed) {
        public Signup { loginId=AccountInput.loginId(loginId); }
        @Override public String toString(){return "Signup[REDACTED]";}
    }
    public record PasswordChange(@NotNull @Size(max = 72) String currentPassword,
                                 @NotNull @Size(min = 12, max = 72) String newPassword) {
        @Override public String toString() { return "PasswordChange[REDACTED]"; }
    }
    public record Deletion(@NotBlank String password) {
        @Override public String toString() { return "Deletion[REDACTED]"; }
    }
    public record Claim(@NotNull @Pattern(regexp = "[A-Za-z0-9_-]{43}") String memberAccessToken) {
        @Override public String toString() { return "Claim[REDACTED]"; }
    }
}
