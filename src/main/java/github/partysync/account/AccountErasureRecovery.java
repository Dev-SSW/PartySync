package github.partysync.account;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import static github.partysync.account.AccountErasureJournal.Status.*;
import static github.partysync.account.AccountErasureJournal.invalid;

@Service
public class AccountErasureRecovery {
    private final JdbcTemplate db;
    private final AccountErasureJournal journal;
    private record Guard(UUID stream, long applied) {}
    private record Receipt(UUID account, boolean stillPresent) {}

    public AccountErasureRecovery(JdbcTemplate db, AccountErasureJournal journal) {
        this.db = db;
        this.journal = journal;
    }

    void prepare(long userId, AccountErasureJournal.Source source) {
        if (!journal.enabled()) return;
        if (!TransactionSynchronizationManager.isActualTransactionActive()) throw invalid();
        var guard = guard();
        if (guard == null) throw invalid();
        var history = journal.read();
        if (!guard.stream().equals(history.stream()) || guard.applied() > history.last()) throw invalid();
        var account = db.queryForObject("SELECT erasure_identity FROM user_account WHERE id=?", UUID.class, userId);
        var entry = journal.start(account, source);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                journal.finish(entry, COMMITTED);
            }
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) journal.finish(entry, ABORTED);
            }
        });
        receive(entry);
    }

    private Guard guard() {
        return db.query("SELECT stream_id,applied_through FROM account_erasure_guard WHERE singleton FOR UPDATE",
            (rs, i) -> new Guard(rs.getObject(1, UUID.class), rs.getLong(2))).stream().findFirst().orElse(null);
    }

    private Guard verifyStream(AccountErasureJournal.Snapshot history) {
        var guard = guard();
        if (guard == null || !guard.stream().equals(history.stream()) || guard.applied() > history.last() ||
            guard.applied() < history.retiredCommitted()) throw invalid();
        return guard;
    }

    private Map<Long, Receipt> receipts(AccountErasureJournal.Snapshot history) {
        Map<Long, Receipt> result = new HashMap<>();
        db.query("""
            SELECT r.sequence,r.account_identity,a.id IS NOT NULL
            FROM account_erasure_receipt r LEFT JOIN user_account a ON a.erasure_identity=r.account_identity
            WHERE r.sequence>?
            """, rs -> {
                result.put(rs.getLong(1), new Receipt(rs.getObject(2, UUID.class), rs.getBoolean(3)));
            }, history.retired());
        return result;
    }

    private void verify(AccountErasureJournal.Snapshot history) {
        verifyStream(history);
        var receipts = receipts(history);
        for (var entry : history.entries()) {
            var receipt = receipts.remove(entry.sequence());
            if (entry.status() == PENDING || (entry.status() == ABORTED && receipt != null) ||
                (entry.status() == COMMITTED && (receipt == null || receipt.stillPresent() ||
                    !entry.account().equals(receipt.account())))) throw invalid();
        }
        if (!receipts.isEmpty()) throw invalid();
    }

    @Transactional
    public void verifyStartup(boolean required) {
        if (!journal.enabled() && !required) return;
        var history = journal.read();
        if (history.last() == 0) {
            db.update("INSERT INTO account_erasure_guard(singleton,stream_id) VALUES(true,?) ON CONFLICT DO NOTHING",
                history.stream());
        }
        verify(history);
    }

    @Transactional
    public void replay(Instant backupStarted, UUID backupStream, long backupSequence, AccountDeletionService deletion) {
        var history = journal.read();
        if (!history.stream().equals(backupStream) || backupSequence < 0 || backupSequence > history.last() ||
            backupStarted.isBefore(history.floor()) || backupStarted.isAfter(Instant.now()) ||
            history.entries().stream().anyMatch(entry -> entry.status() == PENDING)) throw invalid();
        verifyStream(history);
        var receipts = receipts(history);
        for (var entry : history.entries()) {
            if (entry.status() != COMMITTED || receipts.containsKey(entry.sequence())) continue;
            deletion.replay(entry.account());
            receive(entry);
        }
        // A deletion can arrive on the authoritative database during a scratch restore.
        // Roll back this replay on any change and recheck during normal startup.
        if (!history.equals(journal.read())) throw invalid();
        verify(history);
    }

    @Transactional
    public void prune(Instant oldestRecoverableBackup) {
        verify(journal.read());
        var snapshot = journal.prune(oldestRecoverableBackup);
        db.update("DELETE FROM account_erasure_receipt WHERE sequence<=?", snapshot.retired());
    }

    @Transactional
    public void reconcileCommitted() {
        var history = journal.read();
        verifyStream(history);
        var receipts = receipts(history);
        for (var entry : history.entries()) {
            if (entry.status() != PENDING) continue;
            var receipt = receipts.get(entry.sequence());
            if (receipt != null && !receipt.stillPresent() && entry.account().equals(receipt.account()))
                journal.finish(entry, COMMITTED);
        }
        verify(journal.read());
    }

    private void receive(AccountErasureJournal.Entry entry) {
        db.update("INSERT INTO account_erasure_receipt(sequence,account_identity) VALUES (?,?)",
            entry.sequence(), entry.account());
        db.update("UPDATE account_erasure_guard SET applied_through=greatest(applied_through,?) WHERE singleton",
            entry.sequence());
    }
}
