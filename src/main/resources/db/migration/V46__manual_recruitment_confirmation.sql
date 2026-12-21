ALTER TABLE recruitment ADD COLUMN manually_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE recruitment ADD CONSTRAINT ck_recruitment_manually_confirmed
    CHECK (NOT manually_confirmed OR (status = 'CLOSED' AND NOT cancelled));
ALTER TABLE recruitment_success ADD COLUMN manually_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE recruitment_success DROP CONSTRAINT IF EXISTS recruitment_success_participating_count_check;
ALTER TABLE recruitment_success DROP CONSTRAINT IF EXISTS recruitment_success_check;
ALTER TABLE recruitment_success ADD CONSTRAINT ck_recruitment_success_participation
    CHECK (participating_count >= 0 AND (manually_confirmed OR participating_count >= capacity));
