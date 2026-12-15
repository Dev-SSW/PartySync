package github.partysync.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import jakarta.annotation.PostConstruct;

@Configuration
@EnableScheduling
@ConditionalOnProperty(name="app.push.dispatch-enabled", havingValue="true", matchIfMissing=true)
public class PushDispatchScheduler {
    private final SchedulePushNotifications notifications;
    private final github.partysync.recruitment.RecruitmentPushNotifications recruitments;
    private final EngagementPushNotifications engagement;
    private final PushDispatchWakeup wakeup;
    public PushDispatchScheduler(SchedulePushNotifications notifications,
            github.partysync.recruitment.RecruitmentPushNotifications recruitments,
            EngagementPushNotifications engagement,PushDispatchWakeup wakeup) {
        this.notifications=notifications;this.recruitments=recruitments;this.engagement=engagement;this.wakeup=wakeup;
    }
    @PostConstruct
    public void installWorker() { wakeup.setDispatcher(this::dispatch); }

    @Scheduled(fixedDelay=60000,initialDelay=60000)
    public void enqueueEngagement() { engagement.enqueueDue(); }
    @Scheduled(fixedDelay=86400000,initialDelay=86400000)
    public void cleanupEngagement() { engagement.cleanupSent(); }
    // Recovery sweep only; transactions signal the worker after commit.
    @Scheduled(fixedDelay=60000, initialDelay=60000)
    public void recoverDispatch() { wakeup.signal(); }
    private void dispatch() { notifications.dispatch(); recruitments.dispatch(); engagement.dispatch(); }
}
