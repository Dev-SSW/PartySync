package github.partysync.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration
@EnableScheduling
@ConditionalOnProperty(name="app.push.dispatch-enabled", havingValue="true", matchIfMissing=true)
public class PushDispatchScheduler {
    private final SchedulePushNotifications notifications;
    private final github.partysync.recruitment.RecruitmentPushNotifications recruitments;
    private final EngagementPushNotifications engagement;
    public PushDispatchScheduler(SchedulePushNotifications notifications,
            github.partysync.recruitment.RecruitmentPushNotifications recruitments,
            EngagementPushNotifications engagement) {
        this.notifications=notifications;this.recruitments=recruitments;this.engagement=engagement;
    }
    @Scheduled(fixedDelay=60000,initialDelay=60000)
    public void enqueueEngagement() { engagement.enqueueDue(); }
    @Scheduled(fixedDelay=86400000,initialDelay=86400000)
    public void cleanupEngagement() { engagement.cleanupSent(); }
    @Scheduled(fixedDelay=5000, initialDelay=5000)
    public void dispatch() { notifications.dispatch(); recruitments.dispatch(); engagement.dispatch(); }
}
