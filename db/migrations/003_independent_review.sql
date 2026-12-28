BEGIN;

-- Provision a dedicated LOGIN separately and grant it this group role only.
CREATE ROLE neon_review_api NOLOGIN;
CREATE SCHEMA independent_review;
REVOKE ALL ON SCHEMA independent_review FROM PUBLIC;
GRANT USAGE ON SCHEMA independent_review TO neon_review_api;

CREATE TABLE independent_review.reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organizer text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    revealed_at timestamptz,
    archived_at timestamptz
);
CREATE TABLE independent_review.snapshots (
    review_id uuid PRIMARY KEY REFERENCES independent_review.reviews,
    package jsonb NOT NULL
);
CREATE TABLE independent_review.members (
    review_id uuid NOT NULL REFERENCES independent_review.reviews,
    uid text NOT NULL,
    role text NOT NULL CHECK (role IN ('organizer', 'A', 'B')),
    accepted_at timestamptz,
    revoked_at timestamptz,
    PRIMARY KEY (review_id, uid),
    UNIQUE (review_id, role)
);
CREATE TABLE independent_review.drafts (
    review_id uuid NOT NULL,
    uid text NOT NULL,
    evaluation jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (review_id, uid),
    FOREIGN KEY (review_id, uid) REFERENCES independent_review.members
);
CREATE TABLE independent_review.submissions (
    review_id uuid NOT NULL,
    uid text NOT NULL,
    evaluation jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (review_id, uid),
    FOREIGN KEY (review_id, uid) REFERENCES independent_review.members
);
CREATE TABLE independent_review.resolutions (
    review_id uuid PRIMARY KEY REFERENCES independent_review.reviews,
    proposal jsonb NOT NULL,
    proposed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE independent_review.approvals (
    review_id uuid NOT NULL REFERENCES independent_review.resolutions,
    uid text NOT NULL,
    approved boolean NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (review_id, uid),
    FOREIGN KEY (review_id, uid) REFERENCES independent_review.members
);
CREATE TABLE independent_review.events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    review_id uuid NOT NULL,
    uid text NOT NULL,
    kind text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    details jsonb NOT NULL DEFAULT '{}',
    FOREIGN KEY (review_id, uid) REFERENCES independent_review.members
);
CREATE INDEX ON independent_review.events (review_id, id);
CREATE INDEX ON independent_review.members (uid, review_id) WHERE revoked_at IS NULL;
CREATE TABLE independent_review.requests (
    uid text NOT NULL,
    key uuid NOT NULL,
    review_id uuid NOT NULL REFERENCES independent_review.reviews,
    fingerprint text NOT NULL,
    PRIMARY KEY (uid, key)
);

-- Every table denies direct access. The sole definer RPC below checks current
-- membership and stage and returns an explicit per-request projection.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['reviews','snapshots','members','drafts','submissions',
      'resolutions','approvals','events','requests'] LOOP
    EXECUTE format('ALTER TABLE independent_review.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON independent_review.%I FROM PUBLIC, neon_review_api', tbl);
  END LOOP;
END $$;

CREATE FUNCTION independent_review.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Immutable review record';
END $$;

CREATE TRIGGER immutable_snapshot BEFORE UPDATE OR DELETE ON independent_review.snapshots
FOR EACH ROW EXECUTE FUNCTION independent_review.immutable();
CREATE TRIGGER immutable_submission BEFORE UPDATE OR DELETE ON independent_review.submissions
FOR EACH ROW EXECUTE FUNCTION independent_review.immutable();
CREATE TRIGGER immutable_resolution BEFORE UPDATE OR DELETE ON independent_review.resolutions
FOR EACH ROW EXECUTE FUNCTION independent_review.immutable();
CREATE TRIGGER immutable_approval BEFORE UPDATE OR DELETE ON independent_review.approvals
FOR EACH ROW EXECUTE FUNCTION independent_review.immutable();
CREATE TRIGGER immutable_event BEFORE UPDATE OR DELETE ON independent_review.events
FOR EACH ROW EXECUTE FUNCTION independent_review.immutable();

CREATE FUNCTION independent_review.dispatch(
  caller text, op text, target uuid, request_key uuid, payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, independent_review, pg_temp AS $$
DECLARE
  item independent_review.reviews;
  member independent_review.members;
  previous independent_review.requests;
  fingerprint text;
  body jsonb := coalesce(payload, '{}');
  package jsonb;
  submission jsonb;
  is_mutation boolean := op NOT IN ('list','get','export');
  subject text;
BEGIN
  IF caller IS NULL OR length(caller) NOT BETWEEN 1 AND 128 OR
     op IS NULL OR op NOT IN ('list','get','export','create','accept','draft','submit','reveal',
       'discuss','propose','approve','revoke','archive') OR jsonb_typeof(body) <> 'object' OR
     octet_length(body::text) > 64000 OR (is_mutation AND request_key IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '22023';
  END IF;

  IF op = 'list' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (
      SELECT r.id, r.created_at, r.revealed_at, r.archived_at, m.role, m.accepted_at
      FROM independent_review.members m JOIN independent_review.reviews r ON r.id=m.review_id
      WHERE m.uid=caller AND m.revoked_at IS NULL ORDER BY r.created_at DESC LIMIT 100
    ) x), '[]');
  END IF;

  IF is_mutation THEN
    -- Serialize retries, including concurrent creation before a review ID exists.
    PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(caller,request_key)::text,0));
    fingerprint := encode(sha256(convert_to(jsonb_build_array(op,target,body)::text,'UTF8')),'hex');
    SELECT * INTO previous FROM independent_review.requests WHERE uid=caller AND key=request_key;
    IF FOUND THEN
      IF previous.fingerprint <> fingerprint THEN
        RAISE EXCEPTION USING ERRCODE = '23505';
      END IF;
      target := previous.review_id;
      op := 'get';
    END IF;
  END IF;

  IF op = 'create' THEN
    IF target IS NOT NULL OR body ?| ARRAY['uid','role','owner','visibility','files','origin'] OR
       length(coalesce(body->>'reviewerA','')) NOT BETWEEN 1 AND 128 OR
       length(coalesce(body->>'reviewerB','')) NOT BETWEEN 1 AND 128 OR
       body->>'reviewerA' IN (caller, body->>'reviewerB') OR body->>'reviewerB'=caller OR
       (body->>'permission') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
    package := body->'snapshot';
    IF jsonb_typeof(package) IS DISTINCT FROM 'object' OR
       package - ARRAY['text','version','instruction','sources','categories','kind'] <> '{}' OR
       package->>'kind' IS NULL OR package->>'kind' NOT IN ('excerpt','calculation','document','result') OR
       EXISTS (SELECT 1 FROM jsonb_each(package) AS x(k,v) WHERE k <> 'categories' AND jsonb_typeof(v) <> 'string') OR
       length(btrim(coalesce(package->>'text',''))) NOT BETWEEN 1 AND 18000 OR
       length(btrim(coalesce(package->>'version',''))) NOT BETWEEN 1 AND 240 OR
       length(btrim(coalesce(package->>'instruction',''))) NOT BETWEEN 1 AND 4000 OR
       length(btrim(coalesce(package->>'sources',''))) NOT BETWEEN 1 AND 4000 OR
       jsonb_typeof(package->'categories') IS DISTINCT FROM 'array' OR
       jsonb_array_length(package->'categories') NOT BETWEEN 1 AND 12 OR
       EXISTS (SELECT 1 FROM jsonb_array_elements(package->'categories') c
               WHERE jsonb_typeof(c) <> 'string' OR length(btrim(c #>> '{}')) NOT BETWEEN 1 AND 100) OR
       package::text ~* '(https?://|www[.]|firebasestorage[.]|gs://|s3://)' THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
    INSERT INTO independent_review.reviews(organizer) VALUES(caller) RETURNING id INTO target;
    INSERT INTO independent_review.snapshots VALUES (target, package);
    INSERT INTO independent_review.members (review_id,uid,role,accepted_at) VALUES
      (target,caller,'organizer',now()), (target,body->>'reviewerA','A',NULL),(target,body->>'reviewerB','B',NULL);
    INSERT INTO independent_review.events (review_id,uid,kind) VALUES (target,caller,'created');
    INSERT INTO independent_review.requests VALUES (caller,request_key,target,fingerprint);
    op := 'get';
  END IF;

  -- Share lock makes reads linearizable against revocation, while writes take
  -- an exclusive review lock so two submits/reveals/approvals cannot race.
  IF op IN ('get','export') THEN
    SELECT * INTO item FROM independent_review.reviews WHERE id=target FOR SHARE;
  ELSE
    SELECT * INTO item FROM independent_review.reviews WHERE id=target FOR UPDATE;
  END IF;
  SELECT * INTO member FROM independent_review.members
    WHERE review_id=target AND uid=caller AND revoked_at IS NULL;
  IF member.uid IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501'; END IF;

  IF member.accepted_at IS NULL AND op NOT IN ('get','accept') THEN
    RAISE EXCEPTION USING ERRCODE = '42501';
  END IF;
  IF item.archived_at IS NOT NULL AND op NOT IN ('get','export') THEN
    RAISE EXCEPTION USING ERRCODE = '55000';
  END IF;

  IF op = 'accept' THEN
    IF member.accepted_at IS NOT NULL OR item.revealed_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '55000';
    END IF;
    UPDATE independent_review.members SET accepted_at=now() WHERE review_id=target AND uid=caller;
    member.accepted_at := now();
  ELSIF op IN ('draft','submit') THEN
    IF member.role NOT IN ('A','B') THEN RAISE EXCEPTION USING ERRCODE = '42501'; END IF;
    IF item.revealed_at IS NOT NULL OR EXISTS (SELECT 1 FROM independent_review.submissions
         WHERE review_id=target AND uid=caller) THEN RAISE EXCEPTION USING ERRCODE = '55000'; END IF;
    IF body - ARRAY['answer','condition','sources','rationale'] <> '{}' OR
       EXISTS (SELECT 1 FROM jsonb_each(body) AS x(k,v)
         WHERE jsonb_typeof(v) <> 'string' OR length(v #>> '{}') > 6000) OR
       body::text ~* '(https?://|www[.]|firebasestorage[.]|gs://|s3://)' OR
       (op='submit' AND (length(btrim(coalesce(body->>'answer','')))=0
          OR length(btrim(coalesce(body->>'sources','')))=0
          OR length(btrim(coalesce(body->>'rationale','')))=0)) THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
    IF op='submit' THEN
      INSERT INTO independent_review.submissions(review_id,uid,evaluation) VALUES (target,caller,body);
      DELETE FROM independent_review.drafts WHERE review_id=target AND uid=caller;
    ELSE
      INSERT INTO independent_review.drafts(review_id,uid,evaluation) VALUES (target,caller,body)
      ON CONFLICT (review_id,uid) DO UPDATE SET evaluation=excluded.evaluation,updated_at=now();
    END IF;
  ELSIF op IN ('reveal','revoke','archive','propose') THEN
    IF member.role <> 'organizer' THEN RAISE EXCEPTION USING ERRCODE = '42501'; END IF;
    IF op = 'reveal' THEN
      IF item.revealed_at IS NOT NULL OR body->'confirmed' IS DISTINCT FROM 'true'::jsonb OR
        2 <> (SELECT count(*) FROM independent_review.submissions s JOIN independent_review.members m
          ON m.review_id=s.review_id AND m.uid=s.uid WHERE s.review_id=target AND m.revoked_at IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '55000';
      END IF;
      UPDATE independent_review.reviews SET revealed_at=now() WHERE id=target;
      item.revealed_at := now();
    ELSIF op = 'revoke' THEN
      subject := body->>'member';
      UPDATE independent_review.members SET revoked_at=now()
        WHERE review_id=target AND uid=subject AND role IN ('A','B') AND revoked_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '55000'; END IF;
    ELSIF op = 'archive' THEN
      UPDATE independent_review.reviews SET archived_at=now() WHERE id=target;
      item.archived_at := now();
    ELSE
      IF item.revealed_at IS NULL OR 2 <> (SELECT count(*) FROM independent_review.members
          WHERE review_id=target AND role IN ('A','B') AND revoked_at IS NULL) THEN
        RAISE EXCEPTION USING ERRCODE = '55000';
      END IF;
      IF body - ARRAY['answer','rationale'] <> '{}' OR
         jsonb_typeof(body->'answer') IS DISTINCT FROM 'string' OR
         jsonb_typeof(body->'rationale') IS DISTINCT FROM 'string' OR
         length(btrim(body->>'answer')) NOT BETWEEN 1 AND 6000 OR
         length(btrim(body->>'rationale')) NOT BETWEEN 1 AND 6000 OR
         body::text ~* '(https?://|www[.]|firebasestorage[.]|gs://|s3://)' THEN
        RAISE EXCEPTION USING ERRCODE = '22023';
      END IF;
      INSERT INTO independent_review.resolutions(review_id,proposal) VALUES (target,body);
    END IF;
  ELSIF op = 'approve' THEN
    IF member.role NOT IN ('A','B') THEN RAISE EXCEPTION USING ERRCODE = '42501'; END IF;
    IF item.revealed_at IS NULL OR NOT EXISTS (SELECT 1 FROM independent_review.resolutions WHERE review_id=target) THEN
      RAISE EXCEPTION USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(body->'approved') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
    INSERT INTO independent_review.approvals(review_id,uid,approved) VALUES(target,caller,(body->>'approved')::boolean);
  ELSIF op = 'discuss' THEN
    IF item.revealed_at IS NULL OR jsonb_typeof(body->'text') IS DISTINCT FROM 'string' OR
      length(btrim(body->>'text')) NOT BETWEEN 1 AND 4000 OR
      body::text ~* '(https?://|www[.]|firebasestorage[.]|gs://|s3://)' THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
  ELSIF op = 'export' THEN
    -- A local download for the acting member only. A draft or unrevealed
    -- submission never crosses this boundary, including to its own author.
    IF item.revealed_at IS NULL THEN RAISE EXCEPTION USING ERRCODE = '55000'; END IF;
    IF body - ARRAY['snapshot','A','B','resolution'] <> '{}' OR
       EXISTS (SELECT 1 FROM jsonb_each(body) AS x(k,v) WHERE jsonb_typeof(v)<>'boolean') THEN
      RAISE EXCEPTION USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('reviewId',target,'recipient','self','revealedAt',item.revealed_at,
      'snapshot',CASE WHEN body->'snapshot'='true' THEN (SELECT s.package FROM independent_review.snapshots s WHERE s.review_id=target) END,
      'A',CASE WHEN body->'A'='true' THEN (SELECT jsonb_build_object('evaluation',s.evaluation,'at',s.submitted_at)
        FROM independent_review.submissions s JOIN independent_review.members m USING(review_id,uid) WHERE s.review_id=target AND m.role='A') END,
      'B',CASE WHEN body->'B'='true' THEN (SELECT jsonb_build_object('evaluation',s.evaluation,'at',s.submitted_at)
        FROM independent_review.submissions s JOIN independent_review.members m USING(review_id,uid) WHERE s.review_id=target AND m.role='B') END,
      'resolution',CASE WHEN body->'resolution'='true' THEN (SELECT jsonb_build_object(
        'proposal',r.proposal,'proposedAt',r.proposed_at,
        'approvals',(SELECT coalesce(jsonb_agg(jsonb_build_object('role',m.role,'approved',a.approved,'at',a.decided_at) ORDER BY m.role),'[]')
          FROM independent_review.approvals a JOIN independent_review.members m USING(review_id,uid) WHERE a.review_id=target))
        FROM independent_review.resolutions r WHERE r.review_id=target) END));
  END IF;

  IF op NOT IN ('get','export') THEN
    INSERT INTO independent_review.requests VALUES(caller,request_key,target,fingerprint);
    IF op <> 'draft' THEN
      INSERT INTO independent_review.events(review_id,uid,kind,details) VALUES
        (target,caller,op,CASE WHEN op='discuss' THEN jsonb_build_object('text',body->>'text')
                              WHEN op='revoke' THEN jsonb_build_object('member',subject)
                              WHEN op='approve' THEN jsonb_build_object('approved',body->'approved')
                              ELSE '{}' END);
    END IF;
  END IF;

  IF member.accepted_at IS NULL THEN
    RETURN jsonb_build_object('id',target,'role',member.role,'invited',true,'organizer',item.organizer,
      'createdAt',item.created_at,'archivedAt',item.archived_at);
  END IF;

  SELECT s.package INTO package FROM independent_review.snapshots s WHERE s.review_id=target;
  SELECT s.evaluation INTO submission FROM independent_review.submissions s WHERE s.review_id=target AND s.uid=caller;
  RETURN jsonb_build_object('id',target,'role',member.role,'organizer',item.organizer,
    'createdAt',item.created_at,'snapshot',package,'revealedAt',item.revealed_at,'archivedAt',item.archived_at,
    'members',(SELECT jsonb_agg(jsonb_build_object('uid',m.uid,'role',m.role,'accepted',m.accepted_at IS NOT NULL,
       'revoked',m.revoked_at IS NOT NULL,'submitted',s.uid IS NOT NULL) ORDER BY m.role)
      FROM independent_review.members m LEFT JOIN independent_review.submissions s USING(review_id,uid) WHERE m.review_id=target),
    'draft',(SELECT d.evaluation FROM independent_review.drafts d WHERE d.review_id=target AND d.uid=caller),
    'ownSubmission',submission,
    'submissions',CASE WHEN item.revealed_at IS NOT NULL THEN
      (SELECT jsonb_agg(jsonb_build_object('role',m.role,'evaluation',s.evaluation,'at',s.submitted_at) ORDER BY m.role)
       FROM independent_review.submissions s JOIN independent_review.members m USING(review_id,uid) WHERE s.review_id=target) END,
    'proposal',(SELECT r.proposal FROM independent_review.resolutions r WHERE r.review_id=target),
    'approvals',(SELECT coalesce(jsonb_agg(jsonb_build_object('role',m.role,'approved',a.approved,'at',a.decided_at) ORDER BY m.role),'[]')
       FROM independent_review.approvals a JOIN independent_review.members m USING(review_id,uid) WHERE a.review_id=target),
    'events',(SELECT coalesce(jsonb_agg(to_jsonb(e) - 'review_id' ORDER BY e.id),'[]') FROM independent_review.events e
       WHERE e.review_id=target AND (item.revealed_at IS NOT NULL OR e.kind <> 'submit' OR e.uid=caller)));
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA independent_review FROM PUBLIC;
GRANT EXECUTE ON FUNCTION independent_review.dispatch(text,text,uuid,uuid,jsonb) TO neon_review_api;
COMMIT;
