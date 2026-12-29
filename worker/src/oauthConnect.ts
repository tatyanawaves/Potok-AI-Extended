import { inLanguage, languageNow, tell } from './messages';
/**
 * Connecting MCP servers that sign in with OAuth — Higgsfield, and any other
 * server following the MCP authorization spec (protected-resource metadata,
 * dynamic client registration, PKCE).
 *
 * The browser cannot reach such servers directly: they refuse browser origins
 * (Higgsfield answers the CORS preflight with 403) and their tokens should not
 * sit in page storage. So the worker does both halves:
 *
 *   POST /oauth/start       { server }  → URL of the provider's sign-in page
 *   GET  /oauth/callback                → provider redirects here; tokens kept
 *   POST /oauth/status      { server }  → connected or not
 *   POST /oauth/disconnect  { server }
 *   POST /connect/mcp?server=<url>      → MCP proxied with the user's token
 *
 * Tokens are per Potok user and per server, sealed (./taskCrypto) in KV, and
 * refreshed here when they expire. A bot is given the /connect/mcp address
 * like any other tool server; whoever invokes it acts with their own account.
 */

import { seal, open } from './taskCrypto';

export interface KvLike {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
}

export interface OAuthEnv {
    CONNECTOR_TOKENS?: KvLike;
    TASK_SEALING_SECRET?: string;
    PIPEDREAM_CLIENT_SECRET?: string;
}

interface ServerAuth {
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    scopes: string[];
}

interface Tokens {
    access_token: string;
    refresh_token?: string;
    expires_at?: number;
    /** Whose account it is, when the provider says so (Kaggle does). */
    username?: string;
}

type Json = (body: unknown, status: number) => Response;

export const secretOf = (env: OAuthEnv) => env.TASK_SEALING_SECRET || env.PIPEDREAM_CLIENT_SECRET || '';

const hash = async (text: string): Promise<string> => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
};

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const tokenKey = async (uid: string, server: string) => `tok:${uid}:${await hash(server)}`;

export const checkServerUrl = (raw: unknown): string => {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:') throw new Error(tell().onlyHttps);
    return url.toString();
};

/** Finds where to sign in, the way MCP clients are meant to: from the server's own metadata. */
const discover = async (server: string): Promise<ServerAuth> => {
    const url = new URL(server);
    let resourceMeta: any = null;
    for (const candidate of [
        `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`,
        `${url.origin}/.well-known/oauth-protected-resource`
    ]) {
        const r = await fetch(candidate);
        if (r.ok) { resourceMeta = await r.json(); break; }
    }
    // Kaggle names itself with a slash at the end, and answers 404 to two in a row.
    const issuer = String(resourceMeta?.authorization_servers?.[0] || url.origin).replace(/\/+$/, '');

    let meta: any = null;
    for (const candidate of [`${issuer}/.well-known/oauth-authorization-server`, `${issuer}/.well-known/openid-configuration`]) {
        const r = await fetch(candidate);
        if (r.ok) { meta = await r.json(); break; }
    }
    if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
        throw new Error(tell().noOauth);
    }
    return {
        authorizationEndpoint: meta.authorization_endpoint,
        tokenEndpoint: meta.token_endpoint,
        registrationEndpoint: meta.registration_endpoint,
        scopes: resourceMeta?.scopes_supported || ['openid', 'offline_access']
    };
};

/** The standard says `error` is a word; Google's services, Kaggle among them, send an object with a message. */
const reasonIn = (data: any): string => String(data?.error_description || data?.error?.message || (typeof data?.error === 'string' ? data.error : ''));

/** One registered client per server and redirect address, reused by every user. */
const clientFor = async (env: OAuthEnv, server: string, auth: ServerAuth, redirectUri: string, name: string): Promise<string> => {
    const kv = env.CONNECTOR_TOKENS!;
    const key = `client:${await hash(server + redirectUri)}`;
    const cached = await kv.get(key);
    if (cached) return cached;

    if (!auth.registrationEndpoint) throw new Error(tell().noRegistration);
    const r = await fetch(auth.registrationEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            client_name: name,
            redirect_uris: [redirectUri],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none'
        })
    });
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok || !data.client_id) throw new Error(tell().registrationFailed(reasonIn(data) || r.status));
    await kv.put(key, data.client_id);
    return data.client_id;
};

/**
 * The address of the provider's sign-in page, and the one-time state its answer
 * belongs to. `registered` is for a provider that registers apps under one
 * address and lets them sign in with another.
 */
export const beginSignIn = async (
    env: OAuthEnv, uid: string, server: string, redirectUri: string, name = 'Potok', registered = redirectUri
): Promise<{ url: string, state: string }> => {
    const auth = await discover(server);
    const clientId = await clientFor(env, server, auth, registered, name);

    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));

    // Ten minutes to finish signing in; the state is what ties the callback to this user.
    await env.CONNECTOR_TOKENS!.put(`state:${state}`, await seal({
        uid, server, verifier, clientId, redirectUri, tokenEndpoint: auth.tokenEndpoint, language: languageNow()
    }, secretOf(env)), { expirationTtl: 600 });

    const url = new URL(auth.authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', state);
    url.searchParams.set('scope', auth.scopes.join(' '));
    url.searchParams.set('resource', server);
    return { url: url.toString(), state };
};

export const handleOAuthStart = async (
    request: Request, env: OAuthEnv, uid: string, json: Json
): Promise<Response> => {
    if (!env.CONNECTOR_TOKENS || !secretOf(env)) return json({ error: tell().notEnabled }, 501);
    const body: any = await request.json().catch(() => ({}));
    const { url } = await beginSignIn(env, uid, checkServerUrl(body.server), `${new URL(request.url).origin}/oauth/callback`);
    return json({ authorizeUrl: url }, 200);
};

/** What a sign-in was started with, once: null when it is unknown or older than ten minutes. */
export const takePending = async (env: OAuthEnv, state: string): Promise<any | null> => {
    const sealed = await env.CONNECTOR_TOKENS!.get(`state:${state}`);
    if (!sealed) return null;
    await env.CONNECTOR_TOKENS!.delete(`state:${state}`);
    return open<any>(sealed, secretOf(env));
};

/**
 * Tokens just written, for a minute: KV may go on answering that a key is
 * missing for that long after it was looked for, and people act right after
 * signing in. Sealed, as in KV.
 */
const justKept = new Map<string, { sealed: string, until: number }>();
const keepToken = async (env: OAuthEnv, key: string, sealed: string) => {
    await env.CONNECTOR_TOKENS!.put(key, sealed);
    justKept.set(key, { sealed, until: Date.now() + 90_000 });
};
const keptToken = async (env: OAuthEnv, key: string): Promise<string | null> => {
    const fresh = justKept.get(key);
    if (fresh && fresh.until > Date.now()) return fresh.sealed;
    justKept.delete(key);
    return await env.CONNECTOR_TOKENS?.get(key) ?? null;
};

/** Turns the provider's one-time code into a kept token. */
export const completeSignIn = async (env: OAuthEnv, pending: any, code: string): Promise<void> => {
    const tokens = await exchange(pending.tokenEndpoint, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: pending.clientId,
        code_verifier: pending.verifier,
        resource: pending.server
    });
    await keepToken(env, await tokenKey(pending.uid, pending.server), await seal({
        ...tokens, clientId: pending.clientId, tokenEndpoint: pending.tokenEndpoint
    }, secretOf(env)));
};

/** Some of the text comes from the address or the provider, so it is escaped. */
const plain = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const page = (title: string, text: string, status = 200) => new Response(
    `<!doctype html><html lang="${languageNow()}"><meta charset="utf-8"><title>${title}</title>
<body style="font-family:system-ui;background:#020617;color:#e2e8f0;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;max-width:26rem"><h2>${title}</h2><p style="color:#94a3b8">${plain(text)}</p></div>
<script>setTimeout(() => window.close(), 2500)</script></body>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
);

const exchange = async (tokenEndpoint: string, params: Record<string, string>): Promise<Tokens> => {
    const r = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
        body: new URLSearchParams(params).toString()
    });
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok || !data.access_token) throw new Error(reasonIn(data) || `token endpoint ${r.status}`);
    return {
        access_token: data.access_token,
        refresh_token: data.refresh_token || params.refresh_token,
        expires_at: data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : undefined,
        ...(typeof data.username === 'string' && data.username ? { username: data.username } : {})
    };
};

export const handleOAuthCallback = async (request: Request, env: OAuthEnv): Promise<Response> => {
    const url = new URL(request.url);
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (!env.CONNECTOR_TOKENS) return page(tell().oauthOffTitle, tell().oauthOff, 501);
    if (url.searchParams.get('error')) return page(tell().signInCancelled, url.searchParams.get('error_description') || url.searchParams.get('error')!, 400);

    const pending = code ? await takePending(env, state) : null;
    if (!pending) return page(tell().linkExpiredTitle, tell().linkExpired, 400);
    // The provider sends the browser back, whose own language may differ from the app's.
    return inLanguage(pending.language, () => finishSignIn(env, pending, code));
};

const finishSignIn = async (env: OAuthEnv, pending: any, code: string): Promise<Response> => {
    try {
        await completeSignIn(env, pending, code);
        return page(tell().connectedTitle, tell().connected(new URL(pending.server).host));
    } catch (error) {
        return page(tell().connectFailed, error instanceof Error ? error.message : String(error), 502);
    }
};

/** The user's token for a server, refreshed when it is about to expire. */
export const accessToken = async (env: OAuthEnv, uid: string, server: string): Promise<string | null> => {
    const key = await tokenKey(uid, server);
    const sealed = await keptToken(env, key);
    if (!sealed) return null;

    const stored = await open<Tokens & { clientId: string, tokenEndpoint: string }>(sealed, secretOf(env));
    if (!stored.expires_at || stored.expires_at > Date.now() + 60_000 || !stored.refresh_token) return stored.access_token;

    const fresh = await exchange(stored.tokenEndpoint, {
        grant_type: 'refresh_token',
        refresh_token: stored.refresh_token,
        client_id: stored.clientId,
        resource: server
    });
    await keepToken(env, key, await seal({ ...stored, ...fresh }, secretOf(env)));
    return fresh.access_token;
};

/** The account name the provider gave at sign-in, if it gave one. */
export const signedInAs = async (env: OAuthEnv, uid: string, server: string): Promise<string | undefined> => {
    const sealed = await keptToken(env, await tokenKey(uid, server));
    return sealed ? (await open<Tokens>(sealed, secretOf(env))).username : undefined;
};

export const disconnectServer = async (env: OAuthEnv, uid: string, server: string): Promise<void> => {
    const key = await tokenKey(uid, server);
    justKept.delete(key);
    await env.CONNECTOR_TOKENS?.delete(key);
};

export const handleOAuthStatus = async (request: Request, env: OAuthEnv, uid: string, json: Json): Promise<Response> => {
    const body: any = await request.json().catch(() => ({}));
    const server = checkServerUrl(body.server);
    if (!env.CONNECTOR_TOKENS) return json({ connected: false, enabled: false }, 200);
    return json({ connected: Boolean(await keptToken(env, await tokenKey(uid, server))), enabled: true }, 200);
};

export const handleOAuthDisconnect = async (request: Request, env: OAuthEnv, uid: string, json: Json): Promise<Response> => {
    const body: any = await request.json().catch(() => ({}));
    const server = checkServerUrl(body.server);
    await disconnectServer(env, uid, server);
    return json({ ok: true }, 200);
};

/** MCP traffic to a connected server, carried with the caller's own token. */
export const handleConnectedMcp = async (
    request: Request, env: OAuthEnv, uid: string, cors: Record<string, string>
): Promise<Response> => {
    const server = checkServerUrl(new URL(request.url).searchParams.get('server'));
    // Kaggle's sign-in opens the whole account. Bots get ./kaggle's own few
    // tools, where every run waits for a yes, and never this open road.
    const closed = /(^|\.)kaggle\.com$/.test(new URL(server).hostname.replace(/\.$/, ''));
    const token = env.CONNECTOR_TOKENS && !closed ? await accessToken(env, uid, server) : null;
    if (!token) {
        return new Response(JSON.stringify({ error: tell().notConnected(new URL(server).host) }), {
            status: 401, headers: { ...cors, 'Content-Type': 'application/json' }
        });
    }

    const headers: Record<string, string> = {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': request.headers.get('Accept') || 'application/json, text/event-stream'
    };
    for (const name of ['Mcp-Session-Id', 'MCP-Protocol-Version']) {
        const value = request.headers.get(name);
        if (value) headers[name] = value;
    }

    const upstream = await fetch(server, { method: 'POST', headers, body: await request.text() });
    const out = new Headers(cors);
    for (const name of ['Content-Type', 'Mcp-Session-Id']) {
        const value = upstream.headers.get(name);
        if (value) out.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
};
