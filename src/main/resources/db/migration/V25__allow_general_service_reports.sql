-- V20 required a concrete target for every REPORT.
-- A service-wide/party-scoped report may have no target; specific reports must
-- still provide both columns together. Other ticket kinds cannot have targets.
-- PostgreSQL executes a Flyway SQL migration transactionally.
ALTER TABLE service_ticket DROP CONSTRAINT ck_ticket_target;
ALTER TABLE service_ticket ADD CONSTRAINT ck_ticket_target CHECK (
    (kind = 'REPORT' AND (
        (target_type IS NULL AND target_id IS NULL)
        OR (target_type IS NOT NULL AND target_id IS NOT NULL)
    ))
    OR (kind <> 'REPORT' AND target_type IS NULL AND target_id IS NULL)
);
