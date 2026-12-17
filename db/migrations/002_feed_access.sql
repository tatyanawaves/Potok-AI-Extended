BEGIN;

-- The server must pass the UID from a verified Firebase ID token.
-- Grant EXECUTE to a dedicated server role. Never grant table access to that role.
CREATE FUNCTION app.read_feed(post_id text DEFAULT NULL, author_id text DEFAULT NULL, author_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT CASE WHEN author_id IS NOT NULL OR author_name IS NOT NULL THEN (
        SELECT COALESCE(jsonb_agg(data || jsonb_build_object('id', id)
            ORDER BY timestamp_ms DESC, id DESC), '[]'::jsonb)
        FROM (SELECT p.* FROM app.posts p
              WHERE p.author_uid = author_id OR (author_name IS NOT NULL
                  AND p.data ->> 'authorName' = author_name
                  AND NOT EXISTS (SELECT 1 FROM app.posts owned WHERE owned.author_uid = author_id))
              ORDER BY timestamp_ms DESC, id DESC LIMIT 100) AS latest
    ) WHEN post_id IS NULL THEN (
        SELECT COALESCE(jsonb_agg(data || jsonb_build_object('id', id)
            ORDER BY timestamp_ms DESC, id DESC), '[]'::jsonb)
        FROM (SELECT * FROM app.posts ORDER BY timestamp_ms DESC, id DESC LIMIT 200) AS latest
    ) ELSE (
        SELECT COALESCE(jsonb_agg(data || jsonb_build_object('id', id)
            ORDER BY timestamp_ms, id), '[]'::jsonb)
        FROM (SELECT c.* FROM app.post_comments c WHERE c.post_id = read_feed.post_id
              ORDER BY timestamp_ms DESC, id DESC LIMIT 500) AS latest
    ) END;
$$;

CREATE FUNCTION app.write_feed(
    uid text, operation text, post_id text, comment_id text, payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
    current_post app.posts%ROWTYPE;
    current_comment app.post_comments%ROWTYPE;
    saved jsonb;
    new_id text;
    liked_by jsonb;
    changed jsonb;
BEGIN
    IF uid IS NULL OR uid = '' THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sign in required';
    END IF;
    IF operation = 'createPost' THEN
        IF jsonb_typeof(payload) IS DISTINCT FROM 'object'
           OR (payload ? 'authorId' AND payload ->> 'authorId' IS DISTINCT FROM uid)
           OR COALESCE(payload -> 'comments', '[]'::jsonb) <> '[]'::jsonb THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid post';
        END IF;
        new_id := COALESCE(post_id, gen_random_uuid()::text);
        saved := (payload - 'id' - 'comments') || jsonb_build_object(
            'authorId', uid, 'timestamp', (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
            'likes', 0, 'likedBy', '[]'::jsonb);
        INSERT INTO app.posts (id, data) VALUES (new_id, saved) ON CONFLICT (id) DO NOTHING;
        IF NOT FOUND THEN
            SELECT p.data INTO saved FROM app.posts p WHERE p.id = new_id AND p.author_uid = uid;
            IF NOT FOUND THEN
                RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Post ID belongs to another user';
            END IF;
        END IF;
        RETURN saved || jsonb_build_object('id', new_id);
    END IF;

    SELECT p.* INTO current_post FROM app.posts p WHERE p.id = post_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Post not found';
    END IF;
    CASE operation
      WHEN 'deletePost' THEN
        IF current_post.author_uid IS DISTINCT FROM uid THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Only the post author can delete it';
        END IF;
        DELETE FROM app.post_comments c WHERE c.post_id = write_feed.post_id;
        DELETE FROM app.posts p WHERE p.id = current_post.id;
        RETURN jsonb_build_object('id', current_post.id);
      WHEN 'addComment' THEN
        IF jsonb_typeof(payload) IS DISTINCT FROM 'object'
           OR jsonb_typeof(payload -> 'authorName') IS DISTINCT FROM 'string'
           OR char_length(payload ->> 'authorName') NOT BETWEEN 1 AND 100
           OR COALESCE(payload ->> 'authorType', '') NOT IN ('human', 'agent')
           OR jsonb_typeof(payload -> 'content') IS DISTINCT FROM 'string'
           OR char_length(payload ->> 'content') NOT BETWEEN 1 AND 4000
           OR (payload ? 'parentId' AND jsonb_typeof(payload -> 'parentId') <> 'string') THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid comment';
        END IF;
        new_id := gen_random_uuid()::text;
        saved := jsonb_strip_nulls(jsonb_build_object(
            'authorId', uid, 'authorName', payload -> 'authorName', 'authorType', payload -> 'authorType',
            'content', payload -> 'content', 'parentId', payload -> 'parentId',
            'timestamp', (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
            'likes', 0, 'likedBy', '[]'::jsonb));
        INSERT INTO app.post_comments (post_id, id, data) VALUES (current_post.id, new_id, saved);
        RETURN saved || jsonb_build_object('id', new_id);
      WHEN 'deleteComment', 'setCommentLike', 'toggleCommentLike' THEN
        SELECT c.* INTO current_comment FROM app.post_comments c
        WHERE c.post_id = current_post.id AND c.id = comment_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Comment not found';
        END IF;
        IF operation = 'deleteComment' THEN
            IF current_comment.author_uid IS DISTINCT FROM uid AND current_post.author_uid IS DISTINCT FROM uid THEN
                RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Comment deletion denied';
            END IF;
            DELETE FROM app.post_comments c WHERE c.post_id = current_post.id AND c.id = current_comment.id;
            RETURN jsonb_build_object('id', current_comment.id);
        END IF;
        saved := current_comment.data;
      WHEN 'setPostLike', 'togglePostLike' THEN
        saved := current_post.data;
      ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown feed operation';
    END CASE;

    liked_by := COALESCE(saved -> 'likedBy', '[]'::jsonb);
    IF operation IN ('togglePostLike', 'toggleCommentLike') THEN
        payload := jsonb_build_object('liked', NOT (liked_by ? uid));
    END IF;
    IF jsonb_typeof(payload -> 'liked') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Expected liked boolean';
    END IF;
    changed := CASE WHEN payload -> 'liked' = 'true'::jsonb THEN
        CASE WHEN liked_by ? uid THEN liked_by ELSE liked_by || to_jsonb(uid) END
        ELSE liked_by - uid END;
    saved := saved || jsonb_build_object(
        'likes', GREATEST(0, COALESCE((saved ->> 'likes')::int, 0)
            + jsonb_array_length(changed) - jsonb_array_length(liked_by)),
        'likedBy', changed);
    IF operation IN ('setCommentLike', 'toggleCommentLike') THEN
        UPDATE app.post_comments c SET data = saved WHERE c.post_id = current_post.id AND c.id = current_comment.id;
    ELSE
        UPDATE app.posts p SET data = saved WHERE p.id = current_post.id;
    END IF;
    RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION app.read_feed(text,text,text), app.write_feed(text,text,text,text,jsonb) FROM PUBLIC;
COMMIT;
