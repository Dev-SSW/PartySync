package github.partysync.notification;

import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.Objects;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Wake the durable Web Push worker after commit instead of querying three empty
 * queues every two seconds. Wakeups are deduplicated in one-second buckets on
 * one worker thread, preserving later digest due times when an earlier alert arrives.
 * The independent periodic scan recovers missed wakeups/restarts.
 */
@Component
public class PushDispatchWakeup {
    private static final Logger log = LoggerFactory.getLogger(PushDispatchWakeup.class);
    private final boolean enabled;
    private final ScheduledThreadPoolExecutor executor;
    private Runnable dispatcher;
    private final Map<Long,ScheduledFuture<?>> pending = new HashMap<>();
    private static final int MAX_PENDING_BUCKETS = 256;

    public PushDispatchWakeup(@Value("${app.push.dispatch-enabled:true}") boolean enabled) {
        this.enabled = enabled;
        if (enabled) {
            ThreadFactory factory = task -> {
                Thread thread = new Thread(task, "partysync-push-worker");
                thread.setDaemon(true);
                return thread;
            };
            executor = new ScheduledThreadPoolExecutor(1, factory);
            executor.setRemoveOnCancelPolicy(true);
        } else {
            executor = null;
        }
    }

    public synchronized void setDispatcher(Runnable action) {
        dispatcher = Objects.requireNonNull(action);
    }

    /** Never send work from a transaction that might still roll back. */
    public void afterCommit(Duration delay) {
        if (!enabled) return;
        Objects.requireNonNull(delay);
        if (TransactionSynchronizationManager.isSynchronizationActive()
            && TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { signal(delay); }
            });
        } else {
            signal(delay);
        }
    }

    public void signal() { signal(Duration.ZERO); }

    private synchronized void signal(Duration delay) {
        if (!enabled || executor.isShutdown()) return;
        long now = System.currentTimeMillis();
        long target = now + Math.max(0L,delay.toMillis());
        // A bucket is intentionally rounded UP so a digest is never sent early.
        long bucket = Math.floorDiv(target + 999L, 1000L);
        if (pending.containsKey(bucket)) return;
        // Under sustained overload the durable 60s recovery sweep still works.
        if (pending.size() >= MAX_PENDING_BUCKETS) return;
        long wait = Math.max(0L,bucket*1000L-now);
        pending.put(bucket,executor.schedule(() -> runDispatcher(bucket),wait,TimeUnit.MILLISECONDS));
    }

    private void runDispatcher(long bucket) {
        Runnable current;
        synchronized (this) {
            pending.remove(bucket);
            current = dispatcher;
        }
        if (current == null) return;
        try {
            current.run();
        } catch (RuntimeException e) {
            // The durable queue is retried by the periodic fallback.
            log.error("Web Push dispatcher failed; scheduled recovery remains active", e);
        }
    }

    @PreDestroy
    public synchronized void shutdown() {
        if (executor != null) executor.shutdownNow();
    }
}
