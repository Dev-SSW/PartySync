package github.partysync.notification;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import static org.assertj.core.api.Assertions.assertThat;

class PushDispatchWakeupTest {
    @Test void wakeupFiresOnlyAfterTransactionCommit() throws Exception {
        var wakeup=new PushDispatchWakeup(true);
        var calls=new AtomicInteger();
        var delivered=new CountDownLatch(1);
        wakeup.setDispatcher(() -> { calls.incrementAndGet(); delivered.countDown(); });
        try {
            TransactionSynchronizationManager.initSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(true);
            wakeup.afterCommit(Duration.ZERO);
            assertThat(delivered.await(100,TimeUnit.MILLISECONDS)).isFalse();
            var callbacks=TransactionSynchronizationManager.getSynchronizations();
            TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
            callbacks.forEach(TransactionSynchronization::afterCommit);
            assertThat(delivered.await(2,TimeUnit.SECONDS)).isTrue();
            assertThat(calls.get()).isEqualTo(1);
        } finally {
            if (TransactionSynchronizationManager.isSynchronizationActive())
                TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
            wakeup.shutdown();
        }
    }

    @Test void rollbackDoesNotWakeDispatcher() throws Exception {
        var wakeup=new PushDispatchWakeup(true);
        var delivered=new CountDownLatch(1);
        wakeup.setDispatcher(delivered::countDown);
        try {
            TransactionSynchronizationManager.initSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(true);
            wakeup.afterCommit(Duration.ZERO);
            var callbacks=TransactionSynchronizationManager.getSynchronizations();
            TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
            callbacks.forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
            assertThat(delivered.await(150,TimeUnit.MILLISECONDS)).isFalse();
        } finally {
            if (TransactionSynchronizationManager.isSynchronizationActive())
                TransactionSynchronizationManager.clearSynchronization();
            TransactionSynchronizationManager.setActualTransactionActive(false);
            wakeup.shutdown();
        }
    }

    @Test void immediateEventPreemptsPendingDigestWithoutCreatingUnboundedTasks() throws Exception {
        var wakeup=new PushDispatchWakeup(true);
        var delivered=new CountDownLatch(1);
        var calls=new AtomicInteger();
        wakeup.setDispatcher(() -> { calls.incrementAndGet();delivered.countDown(); });
        try {
            for(int i=0;i<200;i++) wakeup.afterCommit(Duration.ofSeconds(60));
            wakeup.afterCommit(Duration.ZERO);
            assertThat(delivered.await(2,TimeUnit.SECONDS)).isTrue();
            assertThat(calls.get()).isEqualTo(1);
        } finally { wakeup.shutdown(); }
    }

    @Test void laterDigestWakeupSurvivesAnImmediateNotification() throws Exception {
        var wakeup=new PushDispatchWakeup(true);
        var delivered=new CountDownLatch(2);
        var calls=new AtomicInteger();
        wakeup.setDispatcher(() -> { calls.incrementAndGet();delivered.countDown(); });
        try {
            wakeup.afterCommit(Duration.ofMillis(1700));
            wakeup.afterCommit(Duration.ZERO);
            assertThat(delivered.await(4,TimeUnit.SECONDS)).isTrue();
            assertThat(calls.get()).isEqualTo(2);
        } finally { wakeup.shutdown(); }
    }

    @Test void disabledDispatcherIgnoresEvents() throws Exception {
        var wakeup=new PushDispatchWakeup(false);
        var delivered=new CountDownLatch(1);
        wakeup.setDispatcher(delivered::countDown);
        wakeup.afterCommit(Duration.ZERO);
        wakeup.signal();
        assertThat(delivered.await(100,TimeUnit.MILLISECONDS)).isFalse();
        wakeup.shutdown();
    }
}
