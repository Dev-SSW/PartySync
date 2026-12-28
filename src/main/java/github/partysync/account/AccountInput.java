package github.partysync.account;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import github.partysync.common.ApiException;
import org.springframework.http.HttpStatus;

public final class AccountInput {
    private AccountInput() { }
    public static String loginId(String raw) {
        return raw == null ? null : raw.strip().toLowerCase(Locale.ROOT);
    }
    /** 비밀번호 공백·Unicode를 임의 변환하지 않으며 BCrypt의 바이트 상한을 지킨다. */
    public static void validatePassword(String password) {
        validatePassword(password, false);
    }
    public static void validatePassword(String password, boolean administrator) {
        int minimum = administrator ? 12 : 6;
        if (password == null || password.isBlank() || password.length() < minimum || password.codePoints().anyMatch(Character::isISOControl) || password.getBytes(StandardCharsets.UTF_8).length > 72)
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_PASSWORD",
                "비밀번호는 " + minimum + "자 이상, UTF-8 72바이트 이하여야 합니다. 공백만 입력하거나 제어문자를 사용할 수 없습니다.");
    }
}
