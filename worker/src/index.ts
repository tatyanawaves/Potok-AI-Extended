/**
 * Potok ↔ Pipedream Connect bridge.
 *
 * Pipedream's MCP endpoint allows browser origins, but it authenticates with a
 * token minted from the project's client_secret — a workspace-wide credential
 * that can act for ANY end user. Handing that to the browser would let any
 * visitor set x-pd-external-user-id to someone else's id and reach their
 * connected accounts, so the token never leaves this worker: MCP traffic is
 * proxied and the user's identity is taken from a verified Firebase ID token
 * rather than from the request body.
 *
 * This is not the LLM worker that was removed earlier. That one held a shared
 * model key and so paid for everyone's usage; this holds no shared resource —
 * each user connects their own Slack, Notion and so on.
 *
 * Endpoints:
 *   POST /pd/connect-token  → short-lived token for the account-connect UI
 *   POST /pd/mcp            → MCP JSON-RPC, proxied with injected credentials
 *   POST /tasks/start       → run an orchestrated meeting here (./agentTasks)
 *   POST /tasks/cancel      → ask a running one to stop
 *   POST /tools/browser     → cloud browser for bots, as MCP (./cloudBrowser)
 *   POST /oauth/*, /connect/mcp → OAuth MCP servers such as Higgsfield (./oauthConnect)
 *   POST /keys/*, /tools/sandbox, /machine → E2B / Daytona sandboxes on each user's key (./sandbox)
 *   POST /tools/cloudrun    → Google Cloud Run deployments in the user's project (./cloudRun)
 *   GET  /health
 */

import { handleBotReply, handleBotReplyStatus, type ReplyEnv } from './botReplies';
import { handlePaperSearch } from './paperWatch';
import { handleScheduleSave, handleScheduleDelete, runDueSchedules } from './schedules';
import { handleSchedulePost, handleUnschedulePost, runDueScheduledPosts } from './scheduledPosts';
import { handleRetention, runRetention } from './retention';
import { botKey } from './botKey';
import { handleNeonFeed, type NeonFeedEnv } from './neonFeed';
import { handleIndependentReview, type ReviewEnv } from './independentReview';
import {
    MAX_FILE_BYTES, keyFor, boardKeyFor, feedKeyFor, feedOwnerOfKey, putFile,
    mayAccessConversation, conversationOfKey, boardOfKey
} from './files';
import { FirestoreRest, hasPro } from './firestoreRest';
import { handleTaskStart, handleTaskCancel, type TaskEnv } from './agentTasks';
import { handleMcpRequest } from './mcpServer';
import { browserTools } from './cloudBrowser';
import { sandboxTools, isProvider, handleKeySet, handleKeyStatus, handleKeyDelete, userGcp, handleMachine, BOARD_ID, type AttachmentSource } from './sandbox';
import { cloudRunTools } from './cloudRun';
import {
    handleOAuthStart, handleOAuthCallback, handleOAuthStatus, handleOAuthDisconnect,
    handleConnectedMcp, type OAuthEnv
} from './oauthConnect';

/**
 * R2 binding, typed structurally for the same reason FileBucket is: the test
 * suite compiles this file under the app's tsconfig, which has no Cloudflare
 * globals. `get` is only needed here, for downloads.
 */
interface AttachmentBucket {
    put(
        key: string,
        value: ArrayBuffer,
        options?: { httpMetadata?: { contentType?: string; contentDisposition?: string } }
    ): Promise<unknown>;
    get(key: string): Promise<{
        body: ReadableStream | null;
        arrayBuffer(): Promise<ArrayBuffer>;
        httpMetadata?: { contentType?: string };
    } | null>;
    list(options: { prefix: string; limit: number }): Promise<{ objects: { key: string }[] }>;
    delete(key: string | string[]): Promise<void>;
}

export interface Env extends TaskEnv, ReplyEnv, OAuthEnv, NeonFeedEnv, ReviewEnv {
    /** Cloudflare Browser Rendering, for the cloud browser tool. */
    BROWSER?: unknown;
    FIREBASE_PROJECT_ID: string;
    PIPEDREAM_PROJECT_ID: string;
    PIPEDREAM_CLIENT_ID: string;
    PIPEDREAM_ENVIRONMENT: string;
    ALLOWED_ORIGINS: string;
    PIPEDREAM_CLIENT_SECRET?: string;
    PIPEDREAM_CONNECT_CLIENT_SECRET?: string;
    /** Attachment storage. Absent until the R2 bucket is bound. */
    FILES?: AttachmentBucket;
}

// --- Firebase ID token verification ---------------------------------------

const JWKS_URL =
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface Jwk {
    kid: string;
    n: string;
    e: string;
    kty: string;
    alg: string;
}

let cachedKeys: { keys: Jwk[]; expiresAt: number } | null = null;

const fetchSigningKeys = async (): Promise<Jwk[]> => {
    if (cachedKeys && cachedKeys.expiresAt > Date.now()) {
        return cachedKeys.keys;
    }

    const response = await fetch(JWKS_URL);
    if (!response.ok) {
        throw new Error(`Could not fetch Google signing keys: ${response.status}`);
    }

    const body = (await response.json()) as { keys: Jwk[] };

    // Respect the endpoint's cache lifetime; fall back to an hour.
    const cacheControl = response.headers.get('cache-control') || '';
    const maxAge = Number(cacheControl.match(/max-age=(\d+)/)?.[1] ?? 3600);

    cachedKeys = { keys: body.keys, expiresAt: Date.now() + maxAge * 1000 };
    return body.keys;
};

const base64UrlDecode = (input: string): Uint8Array => {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='));
    return Uint8Array.from(binary, c => c.charCodeAt(0));
};

/**
 * Verifies a Firebase ID token and returns its uid.
 * Throws when the token is malformed, expired, or not issued for this project.
 */
const verifyIdToken = async (token: string, projectId: string, emulator = false): Promise<string> => {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Malformed token');

    // The Auth emulator issues unsigned tokens. Accepted only when the worker
    // runs locally against it — AUTH_EMULATOR_HOST is never set in production.
    if (emulator) {
        const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
        if (payload.aud !== projectId || !payload.sub) throw new Error('Token audience mismatch');
        return payload.sub as string;
    }

    const [rawHeader, rawPayload, rawSignature] = parts;

    let header: any;
    let payload: any;
    try {
        header = JSON.parse(new TextDecoder().decode(base64UrlDecode(rawHeader)));
        payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(rawPayload)));
    } catch {
        throw new Error('Malformed token');
    }

    if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm');

    const keys = await fetchSigningKeys();
    const jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) throw new Error('Unknown signing key');

    const key = await crypto.subtle.importKey(
        'jwk',
        { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
    );

    const isValid = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        base64UrlDecode(rawSignature),
        new TextEncoder().encode(`${rawHeader}.${rawPayload}`)
    );

    if (!isValid) throw new Error('Invalid token signature');

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp <= now) throw new Error('Token expired');
    if (payload.iat > now + 300) throw new Error('Token issued in the future');
    if (payload.aud !== projectId) throw new Error('Token audience mismatch');
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
        throw new Error('Token issuer mismatch');
    }
    if (!payload.sub) throw new Error('Token has no subject');

    return payload.sub as string;
};

// --- Prompting -------------------------------------------------------------
// --- Pipedream ------------------------------------------------------------

const PIPEDREAM_API = 'https://api.pipedream.com/v1';
const PIPEDREAM_MCP = 'https://remote.mcp.pipedream.net/v3';

/** Access tokens last an hour; re-minting on every call would be wasteful. */
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

const getAccessToken = async (env: Env): Promise<string> => {
    if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
        return cachedAccessToken.token;
    }

    const clientSecret = env.PIPEDREAM_CONNECT_CLIENT_SECRET || env.PIPEDREAM_CLIENT_SECRET;
    if (!clientSecret) {
        throw new Error(
            'Pipedream Connect client secret is not configured'
        );
    }

    const response = await fetch(`${PIPEDREAM_API}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            grant_type: 'client_credentials',
            client_id: env.PIPEDREAM_CLIENT_ID,
            client_secret: clientSecret
        })
    });

    if (!response.ok) {
        // Pipedream's body says which half is wrong (unknown client vs bad
        // secret); without it a 401 here is undiagnosable.
        const detail = await response.text().catch(() => '');
        throw new Error(`Pipedream token exchange failed (${response.status}): ${detail.slice(0, 300)}`);
    }

    const data = (await response.json()) as { access_token: string; expires_in?: number };
    cachedAccessToken = {
        token: data.access_token,
        expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000
    };

    return data.access_token;
};

// --- HTTP helpers ---------------------------------------------------------

export const corsHeaders = (env: Env, origin: string | null): Record<string, string> => {
    const allowed = env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean);
    const isAllowed = origin !== null && allowed.includes(origin);

    return {
        'Access-Control-Allow-Origin': isAllowed ? origin : allowed[0] || '',
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        // MCP-Protocol-Version and Mcp-Session-Id are sent by the MCP client;
        // omitting them here fails the preflight before the request is made.
        'Access-Control-Allow-Headers':
            'Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
        'Access-Control-Expose-Headers': 'Mcp-Session-Id',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin'
    };
};

const json = (body: unknown, status: number, headers: Record<string, string>) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, 'Content-Type': 'application/json' }
    });

/**
 * Verifies the caller and hands back both the uid and the raw token — board
 * membership is checked by replaying that token against Firestore.
 */
const requireCaller = async (
    request: Request, env: Env
): Promise<{ uid: string; idToken: string }> => {
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    if (!token) throw new Error('Missing Firebase ID token');

    return { uid: await verifyIdToken(token, env.FIREBASE_PROJECT_ID, Boolean(env.AUTH_EMULATOR_HOST)), idToken: token };
};

// --- Handlers -------------------------------------------------------------

/**
 * Mints a token for Pipedream's account-connect UI.
 * The external user id comes from the verified Firebase uid, never from the
 * request, so a caller cannot connect accounts on someone else's behalf.
 */
const handleConnectToken = async (
    request: Request, env: Env, uid: string, cors: Record<string, string>
): Promise<Response> => {
    let body: { appSlug?: string } = {};
    try {
        body = (await request.json()) as any;
    } catch {
        // Body is optional here.
    }

    const accessToken = await getAccessToken(env);

    const response = await fetch(
        `${PIPEDREAM_API}/connect/${env.PIPEDREAM_PROJECT_ID}/tokens`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                'X-PD-Environment': env.PIPEDREAM_ENVIRONMENT
            },
            body: JSON.stringify({
                external_user_id: uid,
                scope: 'connect:accounts:write',
                ...(body.appSlug ? { allowed_origins: [], app: body.appSlug } : {})
            })
        }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        return json({ error: 'Pipedream rejected the token request', detail: data }, 502, cors);
    }

    return json(data, 200, cors);
};

/**
 * Searches Pipedream's app catalogue so the UI can show real services with
 * logos instead of asking people to know slugs like "google_sheets".
 */
const handleApps = async (
    request: Request, env: Env, cors: Record<string, string>
): Promise<Response> => {
    let body: { query?: string; after?: string } = {};
    try {
        body = (await request.json()) as any;
    } catch {
        // Empty query lists apps alphabetically from the start.
    }

    const accessToken = await getAccessToken(env);

    const url = new URL(`${PIPEDREAM_API}/connect/apps`);
    if (body.query?.trim()) url.searchParams.set('q', body.query.trim());
    url.searchParams.set('limit', '60');
    // The catalogue is alphabetical and far larger than one page: without
    // forwarding the cursor the UI never gets past the A's.
    if (body.after) url.searchParams.set('after', body.after);

    const response = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` }
    });

    const data = (await response.json().catch(() => ({}))) as any;

    if (!response.ok) {
        return json({ error: 'Pipedream rejected the app search', detail: data }, 502, cors);
    }

    const apps = (data.data || [])
        // Only OAuth/key apps can be connected by an end user.
        .filter((app: any) => app.name_slug)
        .map((app: any) => ({
            slug: app.name_slug,
            name: app.name,
            description: app.description,
            imgSrc: app.img_src,
            categories: app.categories || []
        }));

    return json({
        apps,
        nextCursor: data.page_info?.end_cursor ?? null,
        total: data.page_info?.total_count ?? null
    }, 200, cors);
};

/**
 * Lists the accounts this user has connected, so the app can offer them as
 * tool servers instead of asking people to type app slugs.
 */
const handleAccounts = async (
    _request: Request, env: Env, uid: string, cors: Record<string, string>
): Promise<Response> => {
    const accessToken = await getAccessToken(env);

    const url = new URL(`${PIPEDREAM_API}/connect/${env.PIPEDREAM_PROJECT_ID}/accounts`);
    url.searchParams.set('external_user_id', uid);

    const response = await fetch(url.toString(), {
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-PD-Environment': env.PIPEDREAM_ENVIRONMENT
        }
    });

    const data = (await response.json().catch(() => ({}))) as any;

    if (!response.ok) {
        return json({ error: 'Pipedream rejected the account list', detail: data }, 502, cors);
    }

    // Trimmed to what the UI needs; the raw payload carries credential metadata.
    const accounts = (data.data || []).map((account: any) => ({
        id: account.id,
        name: account.name || account.external_id || account.app?.name,
        appSlug: account.app?.name_slug,
        appName: account.app?.name,
        healthy: account.healthy !== false
    }));

    return json({ accounts }, 200, cors);
};

/**
 * Disconnects one of this user's accounts.
 *
 * The account is looked up among the caller's own connections first: Pipedream
 * would happily delete any account id in the project, so without that check a
 * signed-in user could disconnect someone else's integrations.
 */
const handleDisconnect = async (
    request: Request, env: Env, uid: string, cors: Record<string, string>
): Promise<Response> => {
    let body: { accountId?: string } = {};
    try {
        body = (await request.json()) as any;
    } catch {
        return json({ error: 'Body must be JSON' }, 400, cors);
    }

    if (!body.accountId) {
        return json({ error: 'accountId is required' }, 400, cors);
    }

    const accessToken = await getAccessToken(env);

    const ownedUrl = new URL(`${PIPEDREAM_API}/connect/${env.PIPEDREAM_PROJECT_ID}/accounts`);
    ownedUrl.searchParams.set('external_user_id', uid);

    const ownedResponse = await fetch(ownedUrl.toString(), {
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-PD-Environment': env.PIPEDREAM_ENVIRONMENT
        }
    });

    const owned = (await ownedResponse.json().catch(() => ({}))) as any;
    const isOwn = (owned.data || []).some((account: any) => account.id === body.accountId);

    if (!isOwn) {
        return json({ error: 'That account does not belong to you' }, 403, cors);
    }

    const response = await fetch(
        `${PIPEDREAM_API}/connect/${env.PIPEDREAM_PROJECT_ID}/accounts/${body.accountId}`,
        {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'X-PD-Environment': env.PIPEDREAM_ENVIRONMENT
            }
        }
    );

    if (!response.ok && response.status !== 204) {
        const detail = await response.text().catch(() => '');
        return json({ error: `Pipedream refused the disconnect (${response.status})`, detail }, 502, cors);
    }

    return json({ ok: true }, 200, cors);
};

/** Forwards one MCP JSON-RPC message, adding the credentials and identity. */
const handleMcp = async (
    request: Request, env: Env, uid: string, cors: Record<string, string>
): Promise<Response> => {
    const appSlug = new URL(request.url).searchParams.get('app');
    if (!appSlug) {
        return json({ error: 'Query parameter "app" is required, e.g. ?app=slack' }, 400, cors);
    }

    const accessToken = await getAccessToken(env);
    const rpcBody = await request.text();

    const upstreamHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'x-pd-project-id': env.PIPEDREAM_PROJECT_ID,
        'x-pd-environment': env.PIPEDREAM_ENVIRONMENT,
        'x-pd-external-user-id': uid,
        'x-pd-app-slug': appSlug
    };

    // Carry the session across turns when the client established one.
    const session = request.headers.get('mcp-session-id');
    if (session) upstreamHeaders['Mcp-Session-Id'] = session;

    const protocol = request.headers.get('mcp-protocol-version');
    if (protocol) upstreamHeaders['MCP-Protocol-Version'] = protocol;

    const response = await fetch(PIPEDREAM_MCP, {
        method: 'POST',
        headers: upstreamHeaders,
        body: rpcBody
    });

    const outHeaders: Record<string, string> = {
        ...cors,
        'Content-Type': response.headers.get('content-type') || 'application/json'
    };

    const upstreamSession = response.headers.get('mcp-session-id');
    if (upstreamSession) outHeaders['Mcp-Session-Id'] = upstreamSession;

    // Body passed through as-is: the MCP client understands JSON and SSE alike.
    return new Response(response.body, {
        status: response.status,
        headers: outHeaders
    });
};

/**
 * Decides where an upload may go, and under what key.
 * Returns null when the caller has no claim to the target.
 */
const validStorageId = (value: string): boolean =>
    Boolean(value) && value !== '.' && value !== '..' && !/[\/\\?#%]/.test(value);

const readFileScope = async (env: Env, token: string, boardId: string, channelId: string | null) => {
    const rest = new FirestoreRest({
        projectId: env.FIREBASE_PROJECT_ID, firestoreEmulatorHost: env.FIRESTORE_EMULATOR_HOST
    }, { get: async () => token });
    const board = await rest.get(`boards/${encodeURIComponent(boardId)}`);
    const channel = board && channelId ? await rest.get(`boards/${encodeURIComponent(boardId)}/channels/${encodeURIComponent(channelId)}`) : null;
    return { board, channel };
};

const acceptsUpload = async (env: Env, token: string, boardId: string, channelId: string | null) => {
    const { board, channel } = await readFileScope(env, token, boardId, channelId);
    return board && !board.data.deleting && (!channelId || (channel && !channel.data.deleting));
};

const resolveUploadKey = async (
    env: Env, uid: string, idToken: string, url: URL, name: string
): Promise<string | null> => {
    const conversationId = url.searchParams.get('conversationId');
    if (conversationId) {
        return mayAccessConversation(conversationId, uid) ? keyFor(conversationId, name) : null;
    }

    const boardId = url.searchParams.get('boardId');
    if (boardId) {
        const channelId = url.searchParams.get('channelId');
        if (!validStorageId(boardId) || (channelId !== null && !validStorageId(channelId))) return null;
        return await acceptsUpload(env, idToken, boardId, channelId)
            ? boardKeyFor(boardId, name, channelId) : null;
    }

    // A file for one's own feed post: always under one's own uid.
    if (url.searchParams.get('feed') === '1') return feedKeyFor(uid, name);

    return null;
};

/** Accepts one attachment for a conversation or board the caller belongs to. */
const handleFileUpload = async (
    request: Request, env: Env, uid: string, idToken: string, cors: Record<string, string>
): Promise<Response> => {
    if (!env.FILES) {
        return json({ error: 'Attachment storage is not configured' }, 501, cors);
    }

    const url = new URL(request.url);
    const name = url.searchParams.get('name') || 'file';

    const key = await resolveUploadKey(env, uid, idToken, url, name);
    if (!key) {
        return json({ error: 'That conversation or board is not yours' }, 403, cors);
    }

    const body = await request.arrayBuffer();

    if (body.byteLength === 0) {
        return json({ error: 'Empty file' }, 400, cors);
    }
    if (body.byteLength > MAX_FILE_BYTES) {
        return json(
            { error: `File is larger than ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB` },
            413, cors
        );
    }

    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    await putFile(env.FILES, key, body, contentType);

    // A purge can lock the scope between the first check and the R2 put.
    const boardId = boardOfKey(key);
    if (boardId) {
        try {
            if (!await acceptsUpload(env, idToken, boardId, url.searchParams.get('channelId'))) {
                throw new Error('Board or channel is being removed');
            }
        } catch (error) {
            await env.FILES.delete(key);
            throw error;
        }
    }
    return json({ key, name, size: body.byteLength, contentType }, 200, cors);
};

/**
 * Whether the caller may touch a key at all.
 *
 * Shared by download and delete: the same membership decides both, and having
 * one place for it keeps them from drifting apart.
 */
const mayAccessKey = async (
    env: Env, uid: string, idToken: string, key: string
): Promise<boolean> => {
    const conversationId = conversationOfKey(key);
    if (conversationId) return mayAccessConversation(conversationId, uid);

    const boardId = boardOfKey(key);
    if (boardId && validStorageId(boardId)) {
        return Boolean((await readFileScope(env, idToken, boardId, null)).board);
    }

    // The feed is public to signed-in people, and so are its files.
    if (feedOwnerOfKey(key)) return true;

    return false;
};

// Remove one page per request. Retrying starts at the first remaining key.
const purgeFilePage = async (request: Request, env: Env, uid: string, token: string, cors: Record<string, string>) => {
    if (!env.FILES) return json({ error: 'Attachment storage is not configured' }, 501, cors);
    const { boardId, channelId = null } = await request.json() as { boardId: string; channelId?: string | null };
    if (typeof boardId !== 'string' || !validStorageId(boardId) ||
        (channelId !== null && (typeof channelId !== 'string' || !validStorageId(channelId)))) {
        return json({ error: 'Invalid storage scope' }, 400, cors);
    }
    const { board, channel } = await readFileScope(env, token, boardId, channelId);
    if (board?.data.ownerId !== uid || !(channelId ? channel?.data.deleting : board?.data.deleting)) {
        return json({ error: 'Only the owner can purge a scope marked for deletion' }, 403, cors);
    }
    const prefix = channelId ? `board/${boardId}/channels/${channelId}/` : `board/${boardId}/`;
    const page = await env.FILES.list({ prefix, limit: 100 });
    if (page.objects.length) await env.FILES.delete(page.objects.map(object => object.key));
    return json({ done: !page.objects.length }, 200, cors);
};

/** Removes an attachment while its owner can still access the parent. */
const handleFileDelete = async (
    request: Request, env: Env, uid: string, idToken: string, cors: Record<string, string>
): Promise<Response> => {
    if (!env.FILES) {
        return json({ error: 'Attachment storage is not configured' }, 501, cors);
    }

    let body: { key?: string } = {};
    try {
        body = (await request.json()) as any;
    } catch {
        return json({ error: 'Body must be JSON' }, 400, cors);
    }

    if (!body.key) return json({ error: 'key is required' }, 400, cors);

    // Anyone may read a feed file, but only its author removes it.
    const feedOwner = feedOwnerOfKey(body.key);
    if (feedOwner ? feedOwner !== uid : !(await mayAccessKey(env, uid, idToken, body.key))) {
        return json({ error: 'That file is not yours' }, 403, cors);
    }

    // R2 treats deleting a missing object as success, which is what we want:
    // a retry after a partial failure should not error.
    await env.FILES.delete(body.key);

    return json({ ok: true }, 200, cors);
};

/** Streams an attachment back to someone entitled to its conversation or board. */
const handleFileDownload = async (
    request: Request, env: Env, uid: string, idToken: string, cors: Record<string, string>
): Promise<Response> => {
    if (!env.FILES) {
        return json({ error: 'Attachment storage is not configured' }, 501, cors);
    }

    const key = new URL(request.url).searchParams.get('key') || '';

    if (!(await mayAccessKey(env, uid, idToken, key))) {
        return json({ error: 'That file is not yours' }, 403, cors);
    }

    const object = await env.FILES.get(key);
    if (!object) return json({ error: 'File not found' }, 404, cors);

    return new Response(object.body, {
        headers: {
            ...cors,
            'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
            // Served as a download rather than rendered here: an uploaded HTML
            // or SVG would otherwise execute on the worker's own origin.
            'Content-Disposition': 'attachment',
            // Short on purpose: a deleted attachment stays readable from the
            // browser cache for as long as this lasts. Five minutes still
            // covers scrolling a thread away and back, which is what the
            // caching is for.
            'Cache-Control': 'private, max-age=300',
            // The credential is in a header, not the URL, so without varying on
            // it the browser would serve this cached body to a later request
            // carrying no token at all — including after the user signs out.
            Vary: 'Origin, Authorization'
        }
    });
};

const worker = {
    /** The cron trigger (wrangler.toml): scheduled bot requests that are due. */
    async scheduled(controller: { scheduledTime: number }, env: Env): Promise<void> {
        const published = await runDueScheduledPosts(env, controller.scheduledTime).catch(error => { console.error('[scheduledPosts]', error); return 0; });
        if (published) console.log(`[scheduledPosts] published ${published}`);
        const started = await runDueSchedules(env, controller.scheduledTime);
        if (started) console.log(`[schedules] started ${started}`);
        // Four times an hour is enough, and KV allows only so many listings a day.
        if (Math.floor(controller.scheduledTime / 300_000) % 3 === 1) {
            const erased = await runRetention(env, controller.scheduledTime).catch(error => { console.error('[retention]', error); return 0; });
            if (erased) console.log(`[retention] erased ${erased}`);
        }
    },

    async fetch(request: Request, env: Env): Promise<Response> {
        const origin = request.headers.get('Origin');
        const cors = corsHeaders(env, origin);
        const url = new URL(request.url);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: cors });
        }

        if (url.pathname === '/health') {
            return json({
                ok: true,
                project: env.PIPEDREAM_PROJECT_ID,
                environment: env.PIPEDREAM_ENVIRONMENT,
                secretConfigured: Boolean(env.PIPEDREAM_CONNECT_CLIENT_SECRET || env.PIPEDREAM_CLIENT_SECRET),
                attachments: Boolean(env.FILES),
                cloudBrowser: Boolean(env.BROWSER),
                oauthConnectors: Boolean(env.CONNECTOR_TOKENS),
                serverTasks: Boolean(env.AGENT_TASKS && env.FIREBASE_WEB_API_KEY
                    && (env.TASK_SEALING_SECRET || env.PIPEDREAM_CLIENT_SECRET)),
                durableReplies: Boolean(env.BOT_REPLIES),
                schedules: Boolean(env.BOT_REPLIES && env.CONNECTOR_TOKENS)
            }, 200, cors);
        }

        // The public half of the key bot replies are signed with; 404 when
        // signing is off, which the app reads as "check nothing".
        if (request.method === 'GET' && url.pathname === '/bots/key') {
            const key = await botKey(env);
            return key ? json({ publicKey: key.publicKey }, 200, cors) : json({ error: 'Signing is not configured' }, 404, cors);
        }

        // The provider redirects the user's browser here after sign-in; the
        // one-time state, not a Firebase token, identifies them.
        if (request.method === 'GET' && url.pathname === '/oauth/callback') {
            return handleOAuthCallback(request, env);
        }

        // Downloads are GETs; everything else here is a POST.
        if (request.method !== 'POST' && !(request.method === 'GET' && url.pathname === '/files')) {
            return json({ error: 'Not found' }, 404, cors);
        }

        let uid: string;
        let idToken: string;
        try {
            ({ uid, idToken } = await requireCaller(request, env));
        } catch (error) {
            return json(
                { error: `Unauthorized: ${error instanceof Error ? error.message : String(error)}` },
                401, cors
            );
        }

        try {
            if (url.pathname === '/review') {
                return await handleIndependentReview(request, env, uid, idToken, cors);
            }
            if (url.pathname === '/feed') {
                return await handleNeonFeed(request, env, uid, (body, status) => json(body, status, cors),
                    () => hasPro(new FirestoreRest({
                        projectId: env.FIREBASE_PROJECT_ID, firestoreEmulatorHost: env.FIRESTORE_EMULATOR_HOST
                    }, { get: async () => idToken }), uid));
            }
            if (url.pathname === '/pd/connect-token') {
                return await handleConnectToken(request, env, uid, cors);
            }
            if (url.pathname === '/files' && request.method === 'GET') {
                return await handleFileDownload(request, env, uid, idToken, cors);
            }
            if (url.pathname === '/files/purge') return await purgeFilePage(request, env, uid, idToken, cors);
            if (url.pathname === '/files/delete') {
                return await handleFileDelete(request, env, uid, idToken, cors);
            }
            if (url.pathname === '/files/upload') {
                return await handleFileUpload(request, env, uid, idToken, cors);
            }
            if (url.pathname === '/pd/apps') {
                return await handleApps(request, env, cors);
            }
            if (url.pathname === '/pd/disconnect') {
                return await handleDisconnect(request, env, uid, cors);
            }
            if (url.pathname === '/pd/accounts') {
                return await handleAccounts(request, env, uid, cors);
            }
            if (url.pathname === '/pd/mcp') {
                return await handleMcp(request, env, uid, cors);
            }
            if (url.pathname === '/tools/browser') {
                if (!env.BROWSER) return json({ error: 'Cloud browser is not enabled on this worker' }, 501, cors);
                return await handleMcpRequest(request, 'potok-cloud-browser', browserTools(env.BROWSER), cors);
            }
            const reply = (body: unknown, status: number) => json(body, status, cors);
            if (url.pathname === '/oauth/start') return await handleOAuthStart(request, env, uid, reply);
            if (url.pathname === '/oauth/status') return await handleOAuthStatus(request, env, uid, reply);
            if (url.pathname === '/oauth/disconnect') return await handleOAuthDisconnect(request, env, uid, reply);
            if (url.pathname === '/connect/mcp') return await handleConnectedMcp(request, env, uid, cors);
            if (url.pathname === '/keys/set') return await handleKeySet(request, env, uid, reply);
            if (url.pathname === '/keys/status') return await handleKeyStatus(request, env, uid, reply);
            if (url.pathname === '/keys/delete') return await handleKeyDelete(request, env, uid, reply);
            if (url.pathname === '/tools/cloudrun') {
                return await handleMcpRequest(request, 'potok-cloud-run', cloudRunTools(() => userGcp(env, uid)), cors);
            }
            if (url.pathname === '/tools/sandbox') {
                const provider = url.searchParams.get('provider');
                if (!isProvider(provider)) return json({ error: 'provider must be e2b or daytona' }, 400, cors);
                const board = url.searchParams.get('board') || undefined;
                if (board !== undefined && !BOARD_ID.test(board)) return json({ error: 'bad board id' }, 400, cors);
                const files: AttachmentSource | undefined = board && env.FILES ? {
                    get: key => env.FILES!.get(key),
                    mayRead: async b => validStorageId(b) && Boolean((await readFileScope(env, idToken, b, null)).board)
                } : undefined;
                return await handleMcpRequest(request, `potok-sandbox-${provider}`, sandboxTools(env, uid, provider, board, files), cors);
            }
            if (url.pathname === '/machine') return await handleMachine(request, env, uid, reply, cors);
            if (url.pathname === '/schedules/save') return await handleScheduleSave(request, env, uid, idToken, reply);
            if (url.pathname === '/schedules/delete') return await handleScheduleDelete(request, env, uid, reply);
            if (url.pathname === '/retention') return await handleRetention(request, env, uid, idToken, reply);
            if (url.pathname === '/papers/search') return await handlePaperSearch(request, env, uid, idToken, reply);
            if (url.pathname === '/posts/schedule') return await handleSchedulePost(request, env, uid, idToken, reply);
            if (url.pathname === '/posts/unschedule') return await handleUnschedulePost(request, env, uid, reply);
            if (url.pathname === '/bots/reply/status') return await handleBotReplyStatus(request, env, uid, reply);
            if (url.pathname === '/bots/reply') {
                return await handleBotReply(request, env, uid, idToken, req => worker.fetch(req, env), (body, status) => json(body, status, cors));
            }
            if (url.pathname === '/tasks/start') {
                return await handleTaskStart(request, env, uid, idToken, (body, status) => json(body, status, cors));
            }
            if (url.pathname === '/tasks/cancel') {
                return await handleTaskCancel(request, env, uid, idToken, (body, status) => json(body, status, cors));
            }
            return json({ error: 'Not found' }, 404, cors);
        } catch (error) {
            return json(
                { error: error instanceof Error ? error.message : String(error) },
                502, cors
            );
        }
    }
};

export default worker;
