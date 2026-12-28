package github.partysync.notification;

import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import jakarta.annotation.PostConstruct;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;

@Configuration
@EnableScheduling
@ConditionalOnProperty(name="app.push.dispatch-enabled", havingValue="true", matchIfMissing=true)
public class PushDispatchScheduler {
    private static final Logger log = LoggerFactory.getLogger(PushDispatchScheduler.class);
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
    // Existing durable jobs should not wait for the first 60s recovery sweep
    // after a restart or deployment.
    @EventListener(ApplicationReadyEvent.class)
    public void recoverAtStartup() { wakeup.signal(); }

    @Scheduled(fixedDelay=60000,initialDelay=60000)
    public void enqueueEngagement() { engagement.enqueueDue(); }
    @Scheduled(fixedDelay=86400000,initialDelay=86400000)
    public void cleanupEngagement() { engagement.cleanupSent(); }
    // Recovery sweep only; transactions signal the worker after commit.
    @Scheduled(fixedDelay=60000, initialDelay=60000)
    public void recoverDispatch() { wakeup.signal(); }
    // Each queue drains at most 20 jobs per pass. Immediately schedule another
    // pass if any queue hits that limit; do not strand burst traffic until recovery.
    void dispatch() {
        boolean more=dispatchQueue("schedule", notifications::dispatch);
        more |= dispatchQueue("recruitment", recruitments::dispatch);
        more |= dispatchQueue("engagement", engagement::dispatch);
        if (more) wakeup.signal();
    }

    private boolean dispatchQueue(String queue, BooleanSupplier dispatch) {
        try { return dispatch.getAsBoolean(); }
        catch (RuntimeException error) {
            log.warn("Web Push {} queue interrupted ({}); the recovery sweep will retry it", queue, error.getClass().getSimpleName());
            return false;
        }
    }
}
