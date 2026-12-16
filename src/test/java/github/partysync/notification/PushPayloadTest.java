package github.partysync.notification;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class PushPayloadTest {
    @Test void accountScopeAndPartyMetadataDoNotDependOnTitle() {
        var payload=PushPayload.of("제목","본문","/groups/2","schedule:2:1",
            "SCHEDULE_CHANGED",2L,"친구 파티",10L,30L);
        assertThat(payload).containsEntry("scope","account:10")
            .containsEntry("group","2").containsEntry("party","친구 파티")
            .containsEntry("event","SCHEDULE_CHANGED").containsEntry("tag","schedule:2:1");
        assertThat(PushPayload.of("제목","본문","/groups/3","schedule:3:2",
            "SCHEDULE_CHANGED",3L,"다른 파티",10L,31L)).containsEntry("scope","account:10");
    }
    @Test void guestAndWeeklyScopesRemainDistinct() {
        assertThat(PushPayload.of("제목","본문","/groups/2","schedule:2:1",
            "SCHEDULE_CHANGED",2L,"친구 파티",null,30L)).containsEntry("scope","guest:30");
        assertThat(PushPayload.of("제목","본문","/","engagement:2:WEEKLY:1",
            "WEEKLY_CHECK",2L,"친구 파티",10L,30L))
            .containsEntry("group","multiple").containsEntry("party","여러 파티");
    }
}
