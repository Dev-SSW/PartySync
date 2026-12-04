package github.partysync.post;

import java.net.URI;
import java.util.regex.Pattern;
import github.partysync.common.ApiException;
import org.springframework.http.HttpStatus;

/** Restricted Markdown is data, never executable HTML. Only HTTP(S) link targets are permitted. */
public final class BoardFormatting {
    private BoardFormatting() { }
    private static final Pattern LINK = Pattern.compile("(?<!!)\\[[^\\]\\n]*]\\(([^)\\n]*)\\)");
    public static void validate(PostRequest request) {
        if (!"MARKDOWN_V1".equals(request.contentFormat())) return;
        var matcher = LINK.matcher(request.content());
        while (matcher.find()) {
            int slashes = 0;
            for (int i = matcher.start() - 1; i >= 0 && request.content().charAt(i) == '\\'; i--) slashes++;
            if (slashes % 2 == 1) continue; // Escaped legacy text is not a link.
            if (!safeUrl(matcher.group(1))) throw new ApiException(HttpStatus.BAD_REQUEST, "UNSAFE_LINK", "링크는 사용자 정보가 없는 올바른 http 또는 https 주소를 입력해 주세요.");
        }
    }
    public static boolean safeUrl(String value) {
        try {
            URI uri = URI.create(value);
            return ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))
                    && uri.getHost() != null && uri.getRawUserInfo() == null && !value.contains("\\")
                    && value.chars().noneMatch(Character::isWhitespace);
        } catch (IllegalArgumentException error) { return false; }
    }
}
