import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleIndependentReview, type ReviewEnv } from '../worker/src/independentReview';

const id = '172525b8-abc0-4059-acf4-b65469e27212';
const key = crypto.randomUUID();
const env: ReviewEnv = {
    FIREBASE_PROJECT_ID: 'review-fixture',
    NEON_REVIEW_DATABASE_URL: 'postgresql://fixture:test-only@fixture.neon.tech/staging',
    REVIEW_ALLOWED_UIDS: '*',
    REVIEW_LIMITER: { limit: async () => ({ success: true }) }
};
const call = (json: object, override: Partial<ReviewEnv> = {}) => handleIndependentReview(
    new Request('https://review.invalid/review', { method: 'POST', body: JSON.stringify(json) }),
    { ...env, ...override }, 'verified-fixture', 'emulator-token', {});
afterEach(() => vi.unstubAllGlobals());

describe('Independent Review Worker boundary', () => {
    it('blocks new reviews by default without reaching Firestore or PostgreSQL', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const result = await call({ op: 'create', key });
        expect(result.status).toBe(403);
        expect(result.headers.get('Cache-Control')).toBe('private, no-store');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('keeps authorized reads and local export usable with creation disabled', async () => {
        const fetch = vi.fn(async (_url: string, request: RequestInit) => {
            const { query, params } = JSON.parse(String(request.body));
            expect(query).toContain('independent_review.dispatch($1::text');
            expect(params[0]).toBe('verified-fixture');
            return Response.json({ rows: [[JSON.stringify({ fixture: true })]] });
        });
        vi.stubGlobal('fetch', fetch);
        expect((await call({ op: 'get', id })).status).toBe(200);
        expect((await call({ op: 'export', id, payload: { A: true } })).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('rejects identity and role overrides before forwarding a request', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        expect((await call({ op: 'get', id, uid: 'someone-else', role: 'organizer' })).status).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('refuses to invite an account outside the verified caller’s contacts', async () => {
        const fetch = vi.fn(async (url: string) => {
            expect(url).toContain('/documents/users/verified-fixture?');
            return Response.json({ fields: { following: { arrayValue: { values: [{ stringValue: 'reviewer-a' }] } } } });
        });
        vi.stubGlobal('fetch', fetch);
        const result = await call({ op: 'create', key, payload: { reviewerA: 'reviewer-a', reviewerB: 'outsider' } },
            { INDEPENDENT_REVIEW_ENABLED: 'true' });
        expect(result.status).toBe(403);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('returns authorization errors without including database details', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: '42501', detail: 'SYNTHETIC PRIVATE DATA' },
            { status: 400 })));
        const result = await call({ op: 'get', id });
        expect(result.status).toBe(403);
        expect(await result.json()).toEqual({ error: 'access_denied' });
    });

    it('only uses redirect modes that Cloudflare Workers support', async () => {
        const fetch = vi.fn(async (url: string, _init: RequestInit) => url.includes('/documents/users/')
            ? Response.json({ fields: { following: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'b' }] } } } })
            : Response.json({ rows: [['{}']] }));
        vi.stubGlobal('fetch', fetch);
        const result = await call({ op: 'create', key, payload: { reviewerA: 'a', reviewerB: 'b' } },
            { INDEPENDENT_REVIEW_ENABLED: 'true' });
        expect(result.status).toBe(200);
        expect(fetch.mock.calls.map(([, init]) => init.redirect)).toEqual(['manual', 'manual']);
    });

    it('is closed to everyone until accounts are listed, and to accounts not listed', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        for (const REVIEW_ALLOWED_UIDS of [undefined, '', 'someone, verified-fixture-2']) {
            expect((await call({ op: 'get', id }, { REVIEW_ALLOWED_UIDS })).status).toBe(403);
            const config = await call({ op: 'config' }, { REVIEW_ALLOWED_UIDS, INDEPENDENT_REVIEW_ENABLED: 'true' });
            expect(await config.json()).toEqual({ data: { available: false, createEnabled: false } });
        }
        expect(fetch).not.toHaveBeenCalled();
        const config = await call({ op: 'config' }, { REVIEW_ALLOWED_UIDS: 'x, verified-fixture' });
        expect(await config.json()).toEqual({ data: { available: true, createEnabled: false } });
    });

    it('refuses a reviewer who could not open the invitation', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const result = await call({ op: 'create', key, payload: { reviewerA: 'a', reviewerB: 'b' } },
            { INDEPENDENT_REVIEW_ENABLED: 'true', REVIEW_ALLOWED_UIDS: 'verified-fixture,a' });
        expect(await result.json()).toEqual({ error: 'reviewer_unavailable' });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('limits requests per account and stays closed without a limiter', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const limit = vi.fn(async () => ({ success: false }));
        expect((await call({ op: 'get', id }, { REVIEW_LIMITER: { limit } })).status).toBe(429);
        expect(limit).toHaveBeenCalledWith({ key: 'verified-fixture' });
        expect((await call({ op: 'get', id }, { REVIEW_LIMITER: undefined })).status).toBe(503);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('reports a database limit as such', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: '54000' }, { status: 400 })));
        const result = await call({ op: 'get', id });
        expect(result.status).toBe(429);
        expect(await result.json()).toEqual({ error: 'limit_reached' });
    });
});
