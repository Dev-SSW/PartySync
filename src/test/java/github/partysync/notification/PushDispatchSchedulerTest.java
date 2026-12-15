package github.partysync.notification;

import github.partysync.recruitment.RecruitmentPushNotifications;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;

class PushDispatchSchedulerTest {
    @Test void fullBatchSchedulesAnotherPassWhileAllQueuesRemainChecked() {
        var schedule=mock(SchedulePushNotifications.class);
        var recruitment=mock(RecruitmentPushNotifications.class);
        var engagement=mock(EngagementPushNotifications.class);
        var wakeup=mock(PushDispatchWakeup.class);
        when(recruitment.dispatch()).thenReturn(true);
        var worker=new PushDispatchScheduler(schedule,recruitment,engagement,wakeup);
        worker.dispatch();
        verify(schedule).dispatch();
        verify(recruitment).dispatch();
        verify(engagement).dispatch();
        verify(wakeup).signal();
    }

    @Test void drainedQueuesDoNotRequeueAnIdleDispatch() {
        var schedule=mock(SchedulePushNotifications.class);
        var recruitment=mock(RecruitmentPushNotifications.class);
        var engagement=mock(EngagementPushNotifications.class);
        var wakeup=mock(PushDispatchWakeup.class);
        new PushDispatchScheduler(schedule,recruitment,engagement,wakeup).dispatch();
        verifyNoInteractions(wakeup);
    }
}
