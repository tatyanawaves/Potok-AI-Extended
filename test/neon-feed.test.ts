import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleNeonFeed } from '../worker/src/neonFeed';
import { runDueScheduledPosts } from '../worker/src/scheduledPosts';
import type { ScheduleEnv } from '../worker/src/schedules';

const firestore = vi.hoisted(() => ({
    get: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(),
}));
vi.mock('../worker/src/firestoreRest', () => ({
    FirestoreRest: class {
        get = firestore.get;
        delete = firestore.delete;
        create = firestore.create;
    },
    TokenSource: class {},
}));
vi.mock('../worker/src/agentTasks', () => ({
    firestoreConfig: () => ({}),
    sealingSecret: () => 'test-seal',
}));
vi.mock('../worker/src/taskCrypto', () => ({ open: async () => ({ refreshToken: 'mock-token' }) }));

const env = { NEON_FEED_DATABASE_URL: 'postgresql://test:fake@fake.neon.tech/test' };
const reply = (body: unknown, status: number) => Response.json(body, { status });
const request = (payload: object) => new Request('https://worker.example/feed', {
    method: 'POST', body: JSON.stringify(payload),
});
const sqlResponse = (data: unknown) => Response.json({ rows: [[JSON.stringify(data)]] });

function stubSql() {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
    vi.stubGlobal('fetch', fetch);
    return fetch;
}

afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); });

describe('PostgreSQL feed route', () => {
    it('reads the feed using a parameterized query', async () => {
        const fetch = stubSql();
        fetch.mockResolvedValue(sqlResponse([{ id: 'p1', content: 'Hello' }]));
        const response = await handleNeonFeed(request({ action: 'read', authorId: 'uid-1' }), env, 'verified', reply);
        await expect(response.json()).resolves.toEqual({ data: [{ id: 'p1', content: 'Hello' }] });
        expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
            query: 'SELECT app.read_feed($1, $2, $3)', params: [null, 'uid-1', null],
        });
    });

    it('uses the authenticated UID and rejects an attempt to spoof ownership', async () => {
        const fetch = stubSql();
        fetch.mockResolvedValue(Response.json({ code: '22023' }, { status: 400 }));
        const response = await handleNeonFeed(request({ action: 'createPost', postId: 'chosen', uid: 'other',
            payload: { authorId: 'other' } }), env, 'verified', reply);
        expect(response.status).toBe(400);
        expect(JSON.parse(String(fetch.mock.calls[0][1].body)).params.slice(0, 4)).toEqual(['verified', 'createPost', null, null]);
    });

    it('lets only Neon Pro accounts write as an agent', async () => {
        const fetch = stubSql();
        fetch.mockImplementation(async () => sqlResponse({ id: 'p1' }));
        const post = () => request({ action: 'createPost', payload: { content: 'Hi', authorType: 'agent' } });
        expect((await handleNeonFeed(post(), env, 'verified', reply)).status).toBe(403);
        expect(fetch).not.toHaveBeenCalled();
        expect((await handleNeonFeed(post(), env, 'verified', reply, async () => true)).status).toBe(200);
    });

    it('returns forbidden without exposing database error details', async () => {
        const fetch = stubSql();
        fetch.mockResolvedValue(Response.json({ code: '42501', message: 'database details' }, { status: 400 }));
        const response = await handleNeonFeed(request({ action: 'deleteComment', postId: 'p1', commentId: 'c1' }), env, 'other', reply);
        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toEqual({ error: 'Feed access denied' });
    });
});

describe('PostgreSQL scheduled feed', () => {
    it('leaves the scheduled item queued after a write failure, then retries with the same post ID', async () => {
        const fetch = stubSql();
        fetch.mockResolvedValueOnce(Response.json({ code: '08006' }, { status: 502 }))
            .mockResolvedValueOnce(sqlResponse({ id: 'published' }));
        const key = 'spost:author:planned';
        const kv = {
            list: vi.fn(async () => ({ keys: [{ name: key }], list_complete: true })),
            get: vi.fn(async () => JSON.stringify({ uid: 'author', postId: 'planned', publishAt: 100, sealed: 'x' })),
            delete: vi.fn(async () => {}),
        };
        firestore.get.mockResolvedValue({ data: { content: 'Scheduled', publishAt: 100 } });
        const stagingEnv = { ...env, CONNECTOR_TOKENS: kv } as unknown as ScheduleEnv & typeof env;
        await expect(runDueScheduledPosts(stagingEnv, 200)).resolves.toBe(0);
        expect(kv.delete).not.toHaveBeenCalled();
        expect(firestore.delete).not.toHaveBeenCalled();
        await expect(runDueScheduledPosts(stagingEnv, 200)).resolves.toBe(1);
        const params = fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).params);
        expect(params[0]).toEqual(params[1]);
        expect(params[0][2]).toMatch(/^scheduled-[a-f0-9]{64}$/);
        expect(firestore.create).not.toHaveBeenCalled();
        expect(firestore.delete).toHaveBeenCalledWith('users/author/scheduledPosts/planned');
        expect(kv.delete).toHaveBeenCalledWith(key);
    });
});
