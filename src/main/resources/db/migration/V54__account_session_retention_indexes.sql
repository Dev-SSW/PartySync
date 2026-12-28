CREATE INDEX ix_user_session_retention ON user_session (coalesce(revoked_at, expires_at), id);
CREATE INDEX ix_member_session_retention ON member_session (coalesce(revoked_at, expires_at), id);
