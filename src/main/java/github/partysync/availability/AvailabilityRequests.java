package github.partysync.availability;

import java.time.DayOfWeek;
import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/** 일정 전체 교체 및 날짜별 가능 시간 추가 요청이다. */
public final class AvailabilityRequests {
    private AvailabilityRequests() { }

    /** 내 반복 일정 전체 교체 요청이다. 빈 배열은 전체 삭제다. */
    public record WeeklyUpdate(@NotNull @Size(max = 336) List<@NotNull @Valid WeeklySlot> slots, @PositiveOrZero Long revision) {
        public WeeklyUpdate(List<WeeklySlot> slots) { this(slots, null); }
    }

    /** 날짜별 예외 전체 교체 요청이다. 빈 배열은 하루 전체 불가능이다. */
    public record OverrideUpdate(@NotNull @Size(max = 48) List<@NotNull @Valid Slot> slots, @PositiveOrZero Long revision) {
        public OverrideUpdate(List<Slot> slots) { this(slots, null); }
    }

    /** 선택한 정시 구간만 가능으로 추가한다. 빈 요청은 허용하지 않는다. */
    public record AvailableHours(
            @NotNull @Size(min = 1, max = 24)
            @JsonDeserialize(contentUsing = StrictHourDeserializer.class)
            List<@NotNull @Min(0) @Max(23) Integer> hours) { }

    /** 문자열/소수의 묵시적 정수 변환을 이 요청에 한해 금지한다. */
    public static class StrictHourDeserializer extends ValueDeserializer<Integer> {
        @Override
        public Integer deserialize(JsonParser parser, DeserializationContext context) {
            if (parser.currentToken() != JsonToken.VALUE_NUMBER_INT) {
                return context.reportInputMismatch(Integer.class, "hours must contain JSON integers");
            }
            return parser.getIntValue();
        }
    }

    public record WeeklySlot(@NotNull DayOfWeek dayOfWeek,
                             @NotNull @Min(0) @Max(1439) Integer startMinute,
                             @NotNull @Min(1) @Max(1440) Integer endMinute) { }
    public record Slot(@NotNull @Min(0) @Max(1439) Integer startMinute,
                       @NotNull @Min(1) @Max(1440) Integer endMinute) { }
}
