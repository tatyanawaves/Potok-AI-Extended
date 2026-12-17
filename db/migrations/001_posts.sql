-- Load the feed from a verified Firestore snapshot before enabling application writes.
BEGIN;

CREATE SCHEMA app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;

CREATE FUNCTION app.decode_firestore_value(value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$
BEGIN
    IF value ? 'mapValue' THEN
        RETURN COALESCE((
            SELECT jsonb_object_agg(key, app.decode_firestore_value(item))
            FROM jsonb_each(COALESCE(value #> '{mapValue,fields}', '{}'::jsonb)) AS entries(key, item)
        ), '{}'::jsonb);
    ELSIF value ? 'arrayValue' THEN
        RETURN COALESCE((
            SELECT jsonb_agg(app.decode_firestore_value(item) ORDER BY position)
            FROM jsonb_array_elements(COALESCE(value #> '{arrayValue,values}', '[]'::jsonb))
            WITH ORDINALITY AS entries(item, position)
        ), '[]'::jsonb);
    ELSIF value ? 'integerValue' THEN
        RETURN to_jsonb((value ->> 'integerValue')::bigint);
    ELSIF value ? 'doubleValue' THEN
        RETURN value -> 'doubleValue';
    ELSIF value ? 'stringValue' THEN
        RETURN value -> 'stringValue';
    ELSIF value ? 'booleanValue' THEN
        RETURN value -> 'booleanValue';
    ELSIF value ? 'nullValue' THEN
        RETURN 'null'::jsonb;
    END IF;
    RAISE EXCEPTION 'Unsupported Firestore value in feed snapshot';
END;
$$;

CREATE TABLE app.posts (
    id text PRIMARY KEY CHECK (id <> '' AND id NOT LIKE '%/%'),
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    author_uid text GENERATED ALWAYS AS (data ->> 'authorId') STORED,
    timestamp_ms bigint GENERATED ALWAYS AS ((data ->> 'timestamp')::bigint) STORED NOT NULL
);
CREATE INDEX posts_feed_order ON app.posts (timestamp_ms DESC, id DESC);
CREATE INDEX posts_by_author ON app.posts (author_uid, timestamp_ms DESC, id DESC);

CREATE TABLE app.post_comments (
    post_id text NOT NULL REFERENCES app.posts (id),
    id text NOT NULL CHECK (id <> '' AND id NOT LIKE '%/%'),
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    author_uid text GENERATED ALWAYS AS (data ->> 'authorId') STORED,
    timestamp_ms bigint GENERATED ALWAYS AS ((data ->> 'timestamp')::bigint) STORED NOT NULL,
    PRIMARY KEY (post_id, id)
);
CREATE INDEX post_comments_order ON app.post_comments (post_id, timestamp_ms, id);

ALTER TABLE app.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.post_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.posts, app.post_comments FROM PUBLIC;
REVOKE ALL ON FUNCTION app.decode_firestore_value(jsonb) FROM PUBLIC;

INSERT INTO app.posts (id, data)
SELECT split_part(document_path, '/', 2), app.decode_firestore_value(jsonb_build_object('mapValue', jsonb_build_object('fields', fields)))
FROM firestore_import.documents
WHERE document_path ~ '^posts/[^/]+$';

INSERT INTO app.post_comments (post_id, id, data)
SELECT split_part(document_path, '/', 2), split_part(document_path, '/', 4),
       app.decode_firestore_value(jsonb_build_object('mapValue', jsonb_build_object('fields', fields)))
FROM firestore_import.documents
WHERE document_path ~ '^posts/[^/]+/comments/[^/]+$';

COMMIT;
