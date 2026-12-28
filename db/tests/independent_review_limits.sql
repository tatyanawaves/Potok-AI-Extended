-- Run only in the empty staging database after 004, with the migration owner.
-- Every fixture and temporary role grant is rolled back.
BEGIN;
GRANT neon_review_api TO CURRENT_USER;
SET LOCAL ROLE neon_review_api;
DO $test$
DECLARE
  setup jsonb := '{"reviewerA":"fixture-a","reviewerB":"fixture-b","permission":true,
    "snapshot":{"kind":"excerpt","text":"t","version":"v1","instruction":"i","sources":"s","categories":["c"]}}';
  answer jsonb := '{"answer":"a","sources":"s","rationale":"r"}';
  key uuid := gen_random_uuid();
  rid uuid;
BEGIN
  rid := (independent_review.dispatch('fixture-o','create',NULL,key,setup)->>'id')::uuid;
  FOR i IN 2..20 LOOP PERFORM independent_review.dispatch('fixture-o','create',NULL,gen_random_uuid(),setup); END LOOP;
  BEGIN
    PERFORM independent_review.dispatch('fixture-o','create',NULL,gen_random_uuid(),setup);
    RAISE EXCEPTION 'daily limit missing';
  EXCEPTION WHEN program_limit_exceeded THEN NULL; END;
  IF independent_review.dispatch('fixture-o','create',NULL,key,setup)->>'id' <> rid::text THEN
    RAISE EXCEPTION 'retry blocked by the limit';
  END IF;
  PERFORM independent_review.dispatch('fixture-other','create',NULL,gen_random_uuid(),setup);

  PERFORM independent_review.dispatch('fixture-a','accept',rid,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch('fixture-b','accept',rid,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch('fixture-a','submit',rid,gen_random_uuid(),answer);
  PERFORM independent_review.dispatch('fixture-b','submit',rid,gen_random_uuid(),answer);
  PERFORM independent_review.dispatch('fixture-o','reveal',rid,gen_random_uuid(),'{"confirmed":true}');
  FOR i IN 1..200 LOOP PERFORM independent_review.dispatch('fixture-a','discuss',rid,gen_random_uuid(),'{"text":"x"}'); END LOOP;
  BEGIN
    PERFORM independent_review.dispatch('fixture-b','discuss',rid,gen_random_uuid(),'{"text":"x"}');
    RAISE EXCEPTION 'comment limit missing';
  EXCEPTION WHEN program_limit_exceeded THEN NULL; END;
  PERFORM independent_review.dispatch('fixture-o','revoke',rid,gen_random_uuid(),'{"member":"fixture-b"}');
  PERFORM independent_review.dispatch('fixture-o','archive',rid,gen_random_uuid(),'{}');
END $test$;
ROLLBACK;
