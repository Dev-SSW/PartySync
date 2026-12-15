package github.partysync.notification;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class PushTitlesTest {
    @Test void partyNameAndEventAreVisibleInNotificationTitle() {
        assertThat(PushTitles.party("레이드 파티","새 모임 투표"))
            .isEqualTo("레이드 파티 · 새 모임 투표");
        assertThat(PushTitles.party("스터디","게시판 투표 마감"))
            .isEqualTo("스터디 · 게시판 투표 마감");
    }

    @Test void partyNameIsSingleLineAndLengthBounded() {
        String longParty="아주긴파티이름이무한히이어지는테스트모임입니다";
        String title=PushTitles.party(longParty,"일정 변경");
        assertThat(title).doesNotContain("\n","\r").endsWith("… · 일정 변경");
        assertThat(title.codePointCount(0,title.indexOf(" · "))).isEqualTo(16);
        assertThat(PushTitles.party("정기\n모임\r방","새 댓글"))
            .isEqualTo("정기 모임 방 · 새 댓글");
        assertThat(PushTitles.party(null,"공지")).isEqualTo("파티 · 공지");
    }
}
