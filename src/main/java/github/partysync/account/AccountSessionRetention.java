package github.partysync.account;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountSessionRetention {
    private static final int BATCH = 200;
    private final JdbcTemplate db;
    private final Clock clock;

    public AccountSessionRetention(JdbcTemplate db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    @Scheduled(cron = "0 35 3 * * *", zone = "Asia/Seoul")
    @Transactional
    public void purge() {
        var now = clock.instant();
        var cutoff = Timestamp.from(now.minus(Duration.ofDays(30)));
        db.update("""
            DELETE FROM member_session WHERE id IN (
                SELECT id FROM member_session
                WHERE coalesce(revoked_at,expires_at)<=?
                ORDER BY coalesce(revoked_at,expires_at),id LIMIT ? FOR UPDATE SKIP LOCKED
            )
            """, cutoff, BATCH);
        // Retain the existing replay-detection grace for expired refresh tokens.
        db.update("""
            DELETE FROM account_refresh_token WHERE token_hash IN (
                SELECT token_hash FROM account_refresh_token WHERE expires_at<?
                ORDER BY expires_at,token_hash LIMIT ? FOR UPDATE SKIP LOCKED
            )
            """, Timestamp.from(now.minus(Duration.ofDays(1))), BATCH);
        var parents = db.queryForList("""
            SELECT s.id FROM user_session s WHERE coalesce(s.revoked_at,s.expires_at)<=?
              AND NOT EXISTS (SELECT 1 FROM member_session m WHERE m.user_session_id=s.id)
              AND NOT EXISTS (SELECT 1 FROM account_refresh_token r WHERE r.user_session_id=s.id)
              AND NOT EXISTS (SELECT 1 FROM push_subscription p WHERE p.user_session_id=s.id)
            ORDER BY coalesce(s.revoked_at,s.expires_at),s.id LIMIT ? FOR UPDATE SKIP LOCKED
            """, Long.class, cutoff, BATCH);
        if (parents.isEmpty()) return;
        // A fresh statement sees dependencies committed just before the parent lock.
        db.update("""
            DELETE FROM user_session s WHERE s.id=ANY(?)
              AND NOT EXISTS (SELECT 1 FROM member_session m WHERE m.user_session_id=s.id)
              AND NOT EXISTS (SELECT 1 FROM account_refresh_token r WHERE r.user_session_id=s.id)
              AND NOT EXISTS (SELECT 1 FROM push_subscription p WHERE p.user_session_id=s.id)
            """, statement -> statement.setArray(1, statement.getConnection()
                .createArrayOf("bigint", parents.toArray(Long[]::new))));
    }
}
