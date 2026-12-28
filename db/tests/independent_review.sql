-- Run only in the empty staging database after 003, with the migration owner.
-- Every fixture and temporary role grant is rolled back.
BEGIN;
GRANT neon_review_api TO CURRENT_USER;
SET LOCAL ROLE neon_review_api;
DO $test$
DECLARE
  organizer constant text := 'fixture-organizer';
  a constant text := 'fixture-a';
  b constant text := 'fixture-b';
  outsider constant text := 'fixture-outsider';
  rid uuid;
  calc uuid;
  key uuid;
  created jsonb;
  view jsonb;
  original jsonb := '{"answer":"Text supports A","condition":"","sources":"Synthetic passage v1","rationale":"The last sentence supports A."}';
  competing jsonb := '{"answer":"Text supports B","condition":"","sources":"Synthetic passage v1","rationale":"The first sentence supports B."}';
  draft jsonb := '{"answer":"PRIVATE A DRAFT","sources":"Synthetic passage v1"}';
  setup jsonb := '{"reviewerA":"fixture-a","reviewerB":"fixture-b","permission":true,
    "snapshot":{"kind":"excerpt","text":"Synthetic text: first B, then A.","version":"v1","instruction":"Classify the final claim","sources":"Synthetic passage v1","categories":["A","B"]}}';
BEGIN
  BEGIN
    PERFORM * FROM independent_review.drafts;
    RAISE EXCEPTION 'table read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO independent_review.reviews(organizer) VALUES (outsider);
    RAISE EXCEPTION 'direct write allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='independent_review' AND c.relkind='r' AND c.relrowsecurity) <> 9 THEN
    RAISE EXCEPTION 'RLS missing';
  END IF;
  BEGIN
    PERFORM independent_review.dispatch(organizer,'create',NULL,gen_random_uuid(),
      jsonb_set(setup,'{snapshot,text}','"https://private.example/token"'));
    RAISE EXCEPTION 'private link accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM independent_review.dispatch(organizer,'create',NULL,gen_random_uuid(),setup || '{"files":["fixture"]}');
    RAISE EXCEPTION 'attachment accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  key := gen_random_uuid();
  created := independent_review.dispatch(organizer,'create',NULL,key,setup);
  rid := (created->>'id')::uuid;
  IF independent_review.dispatch(organizer,'create',NULL,key,setup)->>'id' <> rid::text THEN
    RAISE EXCEPTION 'retry created duplicate';
  END IF;
  BEGIN
    PERFORM independent_review.dispatch(organizer,'create',NULL,key,setup || '{"role":"A"}');
    RAISE EXCEPTION 'different payload reused key';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  view := independent_review.dispatch(a,'get',rid,NULL,'{}');
  IF view ? 'snapshot' OR view->'invited' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'snapshot leaked before acceptance';
  END IF;
  BEGIN
    PERFORM independent_review.dispatch(outsider,'get',rid,NULL,'{"uid":"fixture-a","role":"organizer"}');
    RAISE EXCEPTION 'IDOR read succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM independent_review.dispatch(a,'accept',rid,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch(b,'accept',rid,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch(a,'draft',rid,gen_random_uuid(),draft);
  IF independent_review.dispatch(a,'get',rid,NULL,'{}')->'draft' IS DISTINCT FROM draft THEN
    RAISE EXCEPTION 'own draft not restored';
  END IF;
  IF (independent_review.dispatch(b,'get',rid,NULL,'{}')::text LIKE '%PRIVATE A DRAFT%' OR
      independent_review.dispatch(organizer,'get',rid,NULL,'{}')::text LIKE '%PRIVATE A DRAFT%') THEN
    RAISE EXCEPTION 'private draft leaked';
  END IF;
  BEGIN
    PERFORM independent_review.dispatch(organizer,'submit',rid,gen_random_uuid(),original);
    RAISE EXCEPTION 'organizer became reviewer';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM independent_review.dispatch(b,'reveal',rid,gen_random_uuid(),'{"confirmed":true,"role":"organizer"}');
    RAISE EXCEPTION 'role spoofing allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  key := gen_random_uuid();
  PERFORM independent_review.dispatch(a,'submit',rid,key,original);
  PERFORM independent_review.dispatch(a,'submit',rid,key,original);
  BEGIN
    PERFORM independent_review.dispatch(a,'submit',rid,gen_random_uuid(),competing);
    RAISE EXCEPTION 'submission overwritten';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM independent_review.dispatch(organizer,'reveal',rid,gen_random_uuid(),'{"confirmed":true}');
    RAISE EXCEPTION 'premature reveal allowed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM independent_review.dispatch(a,'export',rid,NULL,'{"A":true}');
    RAISE EXCEPTION 'premature export allowed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  IF independent_review.dispatch(b,'get',rid,NULL,'{}')::text LIKE '%Text supports A%' OR
     independent_review.dispatch(organizer,'get',rid,NULL,'{}')::text LIKE '%Text supports A%' THEN
    RAISE EXCEPTION 'submitted assessment leaked before reveal';
  END IF;
  PERFORM independent_review.dispatch(b,'submit',rid,gen_random_uuid(),competing);
  key := gen_random_uuid();
  PERFORM independent_review.dispatch(organizer,'reveal',rid,key,'{"confirmed":true}');
  view := independent_review.dispatch(organizer,'reveal',rid,key,'{"confirmed":true}');
  IF view#>'{submissions,0,evaluation}' IS DISTINCT FROM original OR
     view#>'{submissions,1,evaluation}' IS DISTINCT FROM competing THEN
    RAISE EXCEPTION 'original submissions not intact';
  END IF;
  PERFORM independent_review.dispatch(a,'discuss',rid,gen_random_uuid(),'{"text":"Use the pinned final-claim rule."}');
  key := gen_random_uuid();
  PERFORM independent_review.dispatch(organizer,'propose',rid,key,'{"answer":"A","rationale":"Method targets final claim."}');
  PERFORM independent_review.dispatch(organizer,'propose',rid,key,'{"answer":"A","rationale":"Method targets final claim."}');
  view := independent_review.dispatch(a,'approve',rid,gen_random_uuid(),'{"approved":true}');
  IF jsonb_array_length(view->'approvals') <> 1 THEN RAISE EXCEPTION 'single approval state incorrect'; END IF;
  view := independent_review.dispatch(b,'approve',rid,gen_random_uuid(),'{"approved":true}');
  IF jsonb_array_length(view->'approvals') <> 2 OR view#>'{submissions,0,evaluation}' IS DISTINCT FROM original THEN
    RAISE EXCEPTION 'resolution/approval damaged original';
  END IF;
  view := independent_review.dispatch(a,'export',rid,NULL,'{"A":true,"resolution":true}');
  IF view->>'recipient' IS DISTINCT FROM 'self' OR view ?| ARRAY['B','snapshot','draft','events'] OR
     view#>'{A,evaluation}' IS DISTINCT FROM original THEN
    RAISE EXCEPTION 'export projection incorrect';
  END IF;
  PERFORM independent_review.dispatch(organizer,'revoke',rid,gen_random_uuid(),'{"member":"fixture-b"}');
  BEGIN
    PERFORM independent_review.dispatch(b,'get',rid,NULL,'{}');
    RAISE EXCEPTION 'revoked member read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM independent_review.dispatch(b,'export',rid,NULL,'{"B":true}');
    RAISE EXCEPTION 'revoked member exported';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM independent_review.dispatch(organizer,'archive',rid,gen_random_uuid(),'{}');
  IF independent_review.dispatch(a,'get',rid,NULL,'{}')->>'archivedAt' IS NULL THEN
    RAISE EXCEPTION 'archive status missing';
  END IF;
  BEGIN
    PERFORM independent_review.dispatch(a,'discuss',rid,gen_random_uuid(),'{"text":"Attempted write after archive"}');
    RAISE EXCEPTION 'archived review allowed a write';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;

  setup := jsonb_set(setup,'{snapshot}',
    '{"kind":"calculation","text":"19.9, 20.0, 20.1 °C. Original: >20 °C = 1/3","version":"temperatures-v1","instruction":"Count values strictly above 20 °C","sources":"Three synthetic temperatures, v1","categories":["count"]}');
  calc := (independent_review.dispatch(organizer,'create',NULL,gen_random_uuid(),setup)->>'id')::uuid;
  PERFORM independent_review.dispatch(a,'accept',calc,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch(b,'accept',calc,gen_random_uuid(),'{}');
  PERFORM independent_review.dispatch(a,'submit',calc,gen_random_uuid(),'{"answer":"1/3","condition":">20","sources":"temperatures-v1","rationale":"Only 20.1"}');
  PERFORM independent_review.dispatch(b,'submit',calc,gen_random_uuid(),'{"answer":"2/3","condition":">=20","sources":"temperatures-v1","rationale":"20.0 and 20.1"}');
  view := independent_review.dispatch(organizer,'reveal',calc,gen_random_uuid(),'{"confirmed":true}');
  IF view#>>'{snapshot,version}' <> 'temperatures-v1' OR view#>>'{snapshot,text}' NOT LIKE '%1/3' OR
     view#>>'{submissions,0,evaluation,answer}' <> '1/3' OR view#>>'{submissions,1,evaluation,answer}' <> '2/3' THEN
    RAISE EXCEPTION 'calculation source version or answers changed';
  END IF;
  PERFORM independent_review.dispatch(organizer,'propose',calc,gen_random_uuid(),'{"answer":"2/3","rationale":"Changed condition from strictly above to at least 20."}');
  PERFORM independent_review.dispatch(b,'approve',calc,gen_random_uuid(),'{"approved":true}');
  view := independent_review.dispatch(a,'approve',calc,gen_random_uuid(),'{"approved":false}');
  IF view#>'{approvals,0,approved}' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'dissent lost';
  END IF;
END $test$;

RESET ROLE;
DO $test$
BEGIN
  BEGIN
    UPDATE independent_review.submissions SET evaluation='{}' WHERE uid='fixture-a';
    RAISE EXCEPTION 'immutable trigger missing';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    UPDATE independent_review.snapshots SET package='{}';
    RAISE EXCEPTION 'snapshot could be overwritten';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $test$;
ROLLBACK;
