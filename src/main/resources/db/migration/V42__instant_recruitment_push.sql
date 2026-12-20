ALTER TABLE engagement_push_delivery DROP CONSTRAINT ck_engagement_push_kind;
ALTER TABLE engagement_push_delivery ADD CONSTRAINT ck_engagement_push_kind
  CHECK(kind IN ('START','UNANSWERED_1','UNANSWERED_2','WEEKLY',
                 'NOTICE','COMMENT','POLL_CLOSED','RECRUITMENT_CLOSED','POLL_CREATED','INSTANT_CLOSED'));
