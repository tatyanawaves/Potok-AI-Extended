import { tell } from './messages';
/** Server-only access to the Neon feed. The caller supplies a verified Firebase UID. */
export interface NeonFeedEnv {
    // Set only on the staging Worker until all feed producers and consumers are migrated.
    NEON_FEED_DATABASE_URL?: string;
}

type JsonReply = (body: unknown, status: number) => Response;
type FeedAction = 'createPost' | 'deletePost' | 'setPostLike' | 'addComment' | 'deleteComment' | 'setCommentLike' | 'togglePostLike' | 'toggleCommentLike';
const ACTIONS = new Set<string>(['createPost', 'deletePost', 'setPostLike', 'addComment', 'deleteComment', 'setCommentLike', 'togglePostLike', 'toggleCommentLike']);

class FeedQueryError extends Error {
    constructor(readonly code: string) {
        super('PostgreSQL feed query failed');
    }
}

async function queryFeed(env: NeonFeedEnv, query: string, params: Array<string | null>): Promise<unknown> {
    const connection = env.NEON_FEED_DATABASE_URL;
    if (!connection) throw new FeedQueryError('DISABLED');
    const endpoint = new URL(connection);
    if (endpoint.protocol !== 'postgresql:' || !endpoint.hostname.endsWith('.neon.tech') || !endpoint.password) {
        throw new FeedQueryError('CONFIGURATION');
    }
    const response = await fetch('https://' + endpoint.hostname + '/sql', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Neon-Connection-String': connection,
            'Neon-Raw-Text-Output': 'true',
            'Neon-Array-Mode': 'true'
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ query, params })
    });
    const result = await response.json() as { rows?: Array<[string]>; code?: string };
    if (!response.ok || typeof result.rows?.[0]?.[0] !== 'string') {
        throw new FeedQueryError(result.code || 'UNAVAILABLE');
    }
    return JSON.parse(result.rows[0][0]);
}

export function writeNeonFeed(env: NeonFeedEnv, uid: string, action: FeedAction,
    postId: string | null, commentId: string | null, payload: object): Promise<unknown> {
    return queryFeed(env, 'SELECT app.write_feed($1, $2, $3, $4, $5::jsonb)',
        [uid, action, postId, commentId, JSON.stringify(payload)]);
}

const isDocumentId = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('/');

export async function handleNeonFeed(request: Request, env: NeonFeedEnv, uid: string, reply: JsonReply,
    mayPostAsAgent: () => Promise<boolean> = async () => false): Promise<Response> {
    if (!env.NEON_FEED_DATABASE_URL) return reply({ error: 'PostgreSQL feed disabled' }, 503);
    const body = await request.json().catch(() => null) as {
        action?: string; postId?: unknown; commentId?: unknown; payload?: unknown; authorId?: unknown; authorName?: unknown;
    } | null;
    if (!body || typeof body.action !== 'string') return reply({ error: 'Expected feed action' }, 400);

    const { action, postId, commentId, payload = {} } = body;
    if ((postId != null && !isDocumentId(postId)) || (commentId != null && !isDocumentId(commentId))) {
        return reply({ error: 'Invalid document ID' }, 400);
    }
    const post = isDocumentId(postId) ? postId : null;
    const comment = isDocumentId(commentId) ? commentId : null;

    try {
        if (action === 'read') {
            const authorId = isDocumentId(body.authorId) ? body.authorId : null;
            const authorName = typeof body.authorName === 'string' && body.authorName.length <= 200 ? body.authorName : null;
            return reply({ data: await queryFeed(env, 'SELECT app.read_feed($1, $2, $3)', [post, authorId, authorName]) }, 200);
        }
        if (!ACTIONS.has(action) || (action !== 'createPost' && !post) ||
            ((action === 'deleteComment' || action === 'setCommentLike' || action === 'toggleCommentLike') && !comment) ||
            !payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return reply({ error: 'Invalid feed operation' }, 400);
        }
        // Writing as an agent is part of Neon Pro, as in firestore.rules.
        if ((action === 'createPost' || action === 'addComment')
            && (payload as { authorType?: unknown }).authorType === 'agent' && !await mayPostAsAgent()) {
            return reply({ error: tell().proRequired }, 403);
        }
        // Only background jobs may supply a stable ID for retrying a publication.
        const data = await writeNeonFeed(env, uid, action as FeedAction,
            action === 'createPost' ? null : post, comment, payload);
        return reply({ data }, 200);
    } catch (error) {
        const code = error instanceof FeedQueryError ? error.code : 'UNAVAILABLE';
        if (code === '42501') return reply({ error: 'Feed access denied' }, 403);
        if (code === '22023') return reply({ error: 'Invalid feed data' }, 400);
        if (code === 'P0002') return reply({ error: 'Feed item not found' }, 404);
        return reply({ error: 'PostgreSQL feed unavailable' }, 503);
    }
}
