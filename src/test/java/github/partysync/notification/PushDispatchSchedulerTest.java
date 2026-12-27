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

    @Test void aFailingQueueDoesNotPreventOtherQueuesOrTheNextRecoveryPass() {
        var schedule=mock(SchedulePushNotifications.class);
        var recruitment=mock(RecruitmentPushNotifications.class);
        var engagement=mock(EngagementPushNotifications.class);
        var wakeup=mock(PushDispatchWakeup.class);
        when(schedule.dispatch()).thenThrow(new IllegalStateException("synthetic queue failure")).thenReturn(false);
        when(recruitment.dispatch()).thenReturn(true).thenReturn(false);
        var worker = new PushDispatchScheduler(schedule,recruitment,engagement,wakeup);

        worker.dispatch();
        worker.dispatch();

        verify(schedule,times(2)).dispatch();
        verify(recruitment,times(2)).dispatch();
        verify(engagement,times(2)).dispatch();
        verify(wakeup).signal();
    }
}
