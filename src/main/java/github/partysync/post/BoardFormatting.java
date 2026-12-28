package github.partysync.post;

import java.net.URI;
import java.util.regex.Pattern;
import github.partysync.common.ApiException;
import org.springframework.http.HttpStatus;

/** Restricted Markdown is data, never executable HTML. Only HTTP(S) link targets are permitted. */
public final class BoardFormatting {
    private BoardFormatting() { }
    private static final Pattern LINK = Pattern.compile("\\[[^\\]\\n]*]\\(([^)\\n]*)\\)");
    private static final Pattern CODE = Pattern.compile("`[^`\\n]+`");
    private static final Pattern OPEN_FENCE = Pattern.compile("```[\\w-]*[ \\t\\r]*");
    private static final Pattern CLOSE_FENCE = Pattern.compile("```[ \\t\\r]*");
    public static void validate(PostRequest request) {
        if (!"MARKDOWN_V1".equals(request.contentFormat())) return;
        String[] lines = request.content().split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            int closing = fenceEnd(lines, i);
            if (closing >= 0) {
                i = closing;
                continue;
            }
            validateLine(lines[i]);
        }
    }

    private static int fenceEnd(String[] lines, int start) {
        if (!OPEN_FENCE.matcher(lines[start]).matches()) return -1;
        for (int i = start + 1; i < lines.length; i++) {
            if (CLOSE_FENCE.matcher(lines[i]).matches()) return i;
        }
        return -1;
    }

    private static void validateLine(String line) {
        var code = CODE.matcher(line);
        var link = LINK.matcher(line);
        for (int offset = 0; offset < line.length();) {
            char next = line.charAt(offset);
            if (next == '\\' && offset + 1 < line.length()) {
                offset += 2;
                continue;
            }
            if (next == '`' && code.region(offset, line.length()).lookingAt()) {
                offset = code.end();
                continue;
            }
            if (next == '[' && (offset == 0 || line.charAt(offset - 1) != '!')
                    && link.region(offset, line.length()).lookingAt() && !safeUrl(link.group(1))) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "UNSAFE_LINK",
                    "링크는 사용자 정보가 없는 올바른 http 또는 https 주소를 입력해 주세요.");
            }
            offset++;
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
