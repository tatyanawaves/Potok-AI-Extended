/** Firebase identity is supplied by the authenticated Worker route, never by JSON. */
export interface ReviewEnv {
    FIREBASE_PROJECT_ID: string;
    AUTH_EMULATOR_HOST?: string;
    FIRESTORE_EMULATOR_HOST?: string;
    NEON_REVIEW_DATABASE_URL?: string;
    INDEPENDENT_REVIEW_ENABLED?: string;
    /** Firebase uids separated by commas; "*" lets everyone in. Unset lets nobody in. */
    REVIEW_ALLOWED_UIDS?: string;
    /** Cloudflare rate limiting binding. Without it the route stays closed. */
    REVIEW_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const operations = new Set(['list', 'get', 'export', 'create', 'accept', 'draft',
    'submit', 'reveal', 'discuss', 'propose', 'approve', 'revoke', 'archive']);
const readOperations = new Set(['list', 'get', 'export']);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const contactId = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BYTES = 64_000;
const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

class ReviewError extends Error {
    constructor(readonly code: string, readonly status: number) {
        super(code);
    }
}

/** Reviewers are checked as well: an invitation they could never open would block the review. */
const isAllowed = (env: ReviewEnv, uid: string) => {
    const allowed = (env.REVIEW_ALLOWED_UIDS ?? '').split(',').map(x => x.trim());
    return allowed.includes('*') || allowed.includes(uid);
};

const isObject = (x: unknown): x is Record<string, unknown> =>
    x !== null && typeof x === 'object' && !Array.isArray(x);

async function readBody(request: Request): Promise<unknown> {
    const reader = request.body?.getReader();
    if (!reader) throw new ReviewError('invalid_request', 400);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
    let size = 0;
    let text = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) {
                await reader.cancel();
                throw new ReviewError('too_large', 413);
            }
            text += decoder.decode(value, { stream: true });
        }
        return JSON.parse(text + decoder.decode());
    } catch (error) {
        if (error instanceof ReviewError) throw error;
        throw new ReviewError('invalid_request', 400);
    }
}

// Workers reject redirect: 'error' at run time; 'manual' leaves a 3xx, which is not ok below.
async function verifyContacts(env: ReviewEnv, uid: string, token: string, payload: Record<string, unknown>) {
    const { reviewerA, reviewerB } = payload;
    if (typeof reviewerA !== 'string' || typeof reviewerB !== 'string' ||
        !contactId.test(reviewerA) || !contactId.test(reviewerB) ||
        reviewerA === reviewerB || reviewerA === uid || reviewerB === uid) {
        throw new ReviewError('invalid_contacts', 400);
    }
    if (!isAllowed(env, reviewerA) || !isAllowed(env, reviewerB)) throw new ReviewError('reviewer_unavailable', 403);
    const base = env.AUTH_EMULATOR_HOST && env.FIRESTORE_EMULATOR_HOST
        ? 'http://' + env.FIRESTORE_EMULATOR_HOST
        : 'https://firestore.googleapis.com';
    const response = await fetch(base + '/v1/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) +
        '/databases/(default)/documents/users/' + encodeURIComponent(uid) + '?mask.fieldPaths=following', {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'manual', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new ReviewError(response.status === 404 ? 'contacts_only' : 'unavailable',
        response.status === 404 ? 403 : 503);
    const profile = await response.json() as {
        fields?: { following?: { arrayValue?: { values?: Array<{ stringValue?: string }> } } }
    };
    const following = new Set(profile.fields?.following?.arrayValue?.values?.map(v => v.stringValue) ?? []);
    if (!following.has(reviewerA) || !following.has(reviewerB)) throw new ReviewError('contacts_only', 403);
}

async function queryReview(connection: string, params: Array<string | null>): Promise<unknown> {
    const database = new URL(connection);
    if (database.protocol !== 'postgresql:' || !database.hostname.endsWith('.neon.tech') || !database.password) {
        throw new ReviewError('unavailable', 503);
    }
    const response = await fetch('https://' + database.hostname + '/sql', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Neon-Connection-String': connection,
            'Neon-Raw-Text-Output': 'true',
            'Neon-Array-Mode': 'true'
        },
        redirect: 'manual', signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
            query: 'SELECT independent_review.dispatch($1::text, $2::text, $3::uuid, $4::uuid, $5::jsonb)',
            params
        })
    });
    const result = await response.json() as { rows?: Array<[string]>; code?: string };
    if (response.ok && typeof result.rows?.[0]?.[0] === 'string') return JSON.parse(result.rows[0][0]);
    if (result.code === '42501') throw new ReviewError('access_denied', 403);
    if (result.code === '54000') throw new ReviewError('limit_reached', 429);
    if (result.code === '22023') throw new ReviewError('invalid_data', 400);
    if (result.code === '23505' || result.code === '55000') throw new ReviewError('invalid_stage', 409);
    throw new ReviewError('unavailable', 503);
}

export async function handleIndependentReview(
    request: Request, env: ReviewEnv, uid: string, token: string, cors: Record<string, string>
): Promise<Response> {
    const reply = (data: unknown, status: number) => Response.json(data, {
        status, headers: { ...cors, ...privateHeaders }
    });
    try {
        const body = await readBody(request);
        if (!isObject(body) || Object.keys(body).some(key => !['op','id','key','payload'].includes(key))) {
            throw new ReviewError('invalid_request', 400);
        }
        const { op, id, key, payload = {} } = body;
        const allowed = isAllowed(env, uid);
        if (op === 'config') {
            const available = allowed && Boolean(env.NEON_REVIEW_DATABASE_URL && env.REVIEW_LIMITER);
            return reply({ data: { available, createEnabled: available && env.INDEPENDENT_REVIEW_ENABLED === 'true' } }, 200);
        }
        if (!allowed) throw new ReviewError('access_denied', 403);
        if (!env.REVIEW_LIMITER) throw new ReviewError('unavailable', 503);
        if (!(await env.REVIEW_LIMITER.limit({ key: uid })).success) throw new ReviewError('rate_limited', 429);
        if (typeof op !== 'string' || !operations.has(op) || !isObject(payload) ||
            (op === 'create' || op === 'list' ? id != null : typeof id !== 'string' || !uuid.test(id)) ||
            (!readOperations.has(op) && (typeof key !== 'string' || !uuid.test(key)))) {
            throw new ReviewError('invalid_request', 400);
        }
        if (op === 'create' && env.INDEPENDENT_REVIEW_ENABLED !== 'true') {
            throw new ReviewError('create_disabled', 403);
        }
        if (!env.NEON_REVIEW_DATABASE_URL) throw new ReviewError('unavailable', 503);
        if (op === 'create') await verifyContacts(env, uid, token, payload);
        const data = await queryReview(env.NEON_REVIEW_DATABASE_URL, [
            uid, op, typeof id === 'string' ? id : null,
            readOperations.has(op) ? null : key as string, JSON.stringify(payload)
        ]);
        return reply({ data }, 200);
    } catch (error) {
        // Never return PostgreSQL details or log a review request or response.
        return error instanceof ReviewError ? reply({ error: error.code }, error.status) :
            reply({ error: 'unavailable' }, 503);
    }
}
