package github.partysync.post;

import github.partysync.common.TextInput;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

public record PostRequest(@NotNull @Positive Long categoryId, @NotBlank @Size(max = 200) String title, @NotBlank @Size(max = 20000) String content,
                          @Pattern(regexp = "PLAIN|MARKDOWN_V1") String contentFormat,
                          @Valid BoardPollService.Create poll, @PositiveOrZero Long editRevision) {
    public PostRequest(Long categoryId, String title, String content) { this(categoryId, title, content, "PLAIN", null, null); }
    public PostRequest(Long categoryId, String title, String content, String contentFormat) {
        this(categoryId,title,content,contentFormat,null,null);
    }
    public PostRequest {
        title = TextInput.normalize(title);
        content = TextInput.normalize(content);
        contentFormat = contentFormat == null ? "PLAIN" : contentFormat;
    }
}
