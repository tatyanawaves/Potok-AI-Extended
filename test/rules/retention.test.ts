/** Erasing by term against the real rules: what goes, what stays, and that nothing goes unless the board says so. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteField, doc, getDoc, getDocs, collection, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { handleRetention, runRetention } from '../../worker/src/retention';
import { DAY } from '../../services/retentionCore';

const PROJECT = 'demo-retention';
const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const realFetch = globalThis.fetch;
let env: RulesTestEnvironment;
let kv: Map<string, string>, files: string[], signedIn: boolean, requests: number;

const tokenFor = (uid: string) => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat: now, exp: now + 3600, auth_time: now,
        sub: uid, user_id: uid, firebase: { sign_in_provider: 'custom', identities: {} }
    })}.`;
};
const worker = () => ({
    FIREBASE_PROJECT_ID: PROJECT, FIREBASE_WEB_API_KEY: 'k', TASK_SEALING_SECRET: 'test-only-secret', FIRESTORE_EMULATOR_HOST: HOST,
    CONNECTOR_TOKENS: {
        get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); },
        delete: async (k: string) => { kv.delete(k); },
        list: async ({ prefix }: { prefix: string }) => ({ keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true })
    },
    FILES: { delete: async (keys: string[]) => { files.push(...keys); } }
}) as any;
const json = (body: unknown, status: number) => Response.json(body, { status });
const ask = (uid: string, days: unknown, refresh = uid) => handleRetention(
    new Request('https://w.test/retention', { method: 'POST', body: JSON.stringify({ boardId: 'b1', days, refreshToken: refresh }) }),
    worker(), uid, tokenFor(uid), json);

const seed = (rows: Record<string, any>) => env.withSecurityRulesDisabled(async c => {
    const all = Object.entries(rows);
    for (let i = 0; i < all.length; i += 400) {
        const batch = writeBatch(c.firestore() as any);
        for (const [at, data] of all.slice(i, i + 400)) batch.set(doc(c.firestore() as any, at), data);
        await batch.commit();
    }
});
const ids = async (at: string): Promise<string[]> => {
    let found: string[] = [];
    await env.withSecurityRulesDisabled(async c => { found = (await getDocs(collection(c.firestore() as any, at))).docs.map(d => d.id); });
    return found.sort();
};
const board = async () => { let data: any; await env.withSecurityRulesDisabled(async c => { data = (await getDoc(doc(c.firestore() as any, 'boards/b1'))).data(); }); return data; };
const as = (uid: string) => env.authenticatedContext(uid).firestore() as any;

const NOW = Date.now(), LATER = NOW + 8 * DAY;
const message = (channelId: string, timestamp: number, more = {}) => ({ boardId: 'b1', channelId, authorId: 'bob', postedBy: 'bob', authorName: 'B', authorType: 'human', content: 'x', mentions: [], timestamp, ...more });
const OLD = NOW - 40 * DAY;

beforeAll(async () => {
    const [host, port] = HOST.split(':');
    env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) } });
});
afterAll(async () => { await env?.cleanup(); });
afterEach(() => { globalThis.fetch = realFetch; });
beforeEach(async () => {
    kv = new Map(); files = []; signedIn = true; requests = 0;
    globalThis.fetch = (async (url: any, init?: any) => {
        requests++;
        if (!String(url).includes('securetoken')) return realFetch(url, init);
        const uid = new URLSearchParams(init.body).get('refresh_token')!;
        return signedIn ? Response.json({ id_token: tokenFor(uid), expires_in: 3600 }) : Response.json({ error: { message: 'TOKEN_EXPIRED' } }, { status: 400 });
    }) as any;
    await env.clearFirestore();
    const member = (id: string, role: string) => ({ id, name: id, type: 'human', role, addedAt: 1 });
    await seed({
        'boards/b1': { name: 'T', ownerId: 'alice', members: [member('alice', 'owner'), member('bob', 'member')], memberIds: ['alice', 'bob'], botIds: [], createdAt: 1 },
        'boards/b1/channels/c1': { boardId: 'b1', name: 'general', createdAt: 1 },
        'boards/b1/channels/c2': { boardId: 'b1', name: 'quiet', createdAt: 1 },
        'boards/b1/channels/c1/messages/old': message('c1', OLD, { attachments: [{ key: 'board/b1/channels/c1/f', name: 'f' }, { key: 'board/b2/channels/c1/theirs', name: 'g' }] }),
        'boards/b1/channels/c1/messages/new': message('c1', NOW, { attachments: [{ key: 'board/b1/channels/c1/kept', name: 'k' }] }),
        'boards/b1/channels/c2/messages/new': message('c2', NOW),
        'boards/b1/channels/c1/memory/summary': { text: 's', coveredUntil: OLD }, 'boards/b1/channels/c2/memory/summary': { text: 's', coveredUntil: NOW },
        'boards/b1/notes/old': { text: 'n', author: 'x', createdAt: OLD }, 'boards/b1/notes/new': { text: 'n', author: 'x', createdAt: NOW },
        'boards/b1/tasks/done': { status: 'done', createdAt: OLD }, 'boards/b1/tasks/works': { status: 'running', createdAt: OLD }, 'boards/b1/tasks/new': { status: 'done', createdAt: NOW },
        'boards/b1/decisions/d': { decision: 'd', at: new Date(OLD) }, 'boards/b1/papers/p': { title: 'p', createdAt: OLD }, 'boards/b1/kbChunks/k': { text: 'k', createdAt: OLD }
    });
});

describe('erasing by term', () => {
    it('is off by default, and only the owner turns it on, a week ahead', async () => {
        expect(await runRetention(worker(), LATER)).toBe(0);
        expect((await ask('bob', 30)).status).toBe(403);
        expect((await ask('alice', 30, 'bob')).status).toBe(403);
        for (const days of [0, 1, -30, '30', undefined]) expect((await ask('alice', days)).status).toBe(400);
        expect(kv.size).toBe(0);
        await assertFails(updateDoc(doc(as('bob'), 'boards/b1'), { retention: { days: 30, nextAt: 1 } }));
        expect((await ask('alice', 30)).status).toBe(200);
        const { retention } = await board();
        expect(retention.days).toBe(30);
        expect(retention.nextAt).toBeGreaterThanOrEqual(NOW + 7 * DAY);
        expect([...kv.values()][0]).not.toContain('"refreshToken"');
        expect(await runRetention(worker(), NOW + 6 * DAY)).toBe(0);
        expect(await ids('boards/b1/channels/c1/messages')).toEqual(['new', 'old']);
        await assertFails(updateDoc(doc(as('bob'), 'boards/b1'), { retention: deleteField() }));
    });

    it('erases what is past the term with its own files, and nothing else', async () => {
        await ask('alice', 30);
        expect(await runRetention(worker(), LATER)).toBe(4);
        expect(files).toEqual(['board/b1/channels/c1/f']);
        expect(await ids('boards/b1/channels/c1/messages')).toEqual(['new']);
        expect(await ids('boards/b1/channels/c2/messages')).toEqual(['new']);
        expect(await ids('boards/b1/channels/c1/memory')).toEqual([]);
        expect(await ids('boards/b1/channels/c2/memory')).toEqual(['summary']);
        expect(await ids('boards/b1/notes')).toEqual(['new']);
        expect(await ids('boards/b1/tasks')).toEqual(['new', 'works']);
        for (const kept of ['decisions', 'papers', 'kbChunks']) expect(await ids(`boards/b1/${kept}`)).toHaveLength(1);
        expect((await board()).retention).toEqual({ days: 30, nextAt: LATER + 7 * DAY });
        requests = 0;
        expect(await runRetention(worker(), LATER + DAY)).toBe(0);
        expect(requests).toBe(0);
    });

    it('erases nothing once the board no longer says so, even with the record left', async () => {
        await ask('alice', 30);
        await updateDoc(doc(as('alice'), 'boards/b1'), { retention: deleteField() });
        expect(await runRetention(worker(), LATER)).toBe(0);
        expect(await ids('boards/b1/channels/c1/messages')).toEqual(['new', 'old']);
        expect(kv.size).toBe(0);
        // A term nobody could have chosen is not guessed at.
        await ask('alice', 30);
        await updateDoc(doc(as('alice'), 'boards/b1'), { retention: { days: 0, nextAt: 1 } });
        expect(await runRetention(worker(), LATER)).toBe(0);
        expect(await ids('boards/b1/notes')).toEqual(['new', 'old']);
    });

    it('forgets the sign-in when turned off, and when it has ended', async () => {
        await ask('alice', 30);
        await ask('bob', null);
        expect(kv.size).toBe(1);
        await ask('alice', null);
        expect(kv.size).toBe(0);
        await ask('alice', 30);
        signedIn = false;
        expect(await runRetention(worker(), LATER)).toBe(0);
        expect(kv.size).toBe(0);
        expect(await ids('boards/b1/channels/c1/messages')).toEqual(['new', 'old']);
    });

    it('does a large board in short runs, over many channels', async () => {
        await seed(Object.fromEntries([
            ...Array.from({ length: 420 }, (_, i) => [`boards/b1/channels/c1/messages/m${i}`, message('c1', OLD - i)]),
            ...Array.from({ length: 25 }, (_, i) => [`boards/b1/channels/x${i}`, { boardId: 'b1', name: `x${i}`, createdAt: 1 }]),
            ...Array.from({ length: 25 }, (_, i) => [`boards/b1/channels/x${i}/messages/m`, message(`x${i}`, OLD)])
        ]));
        await ask('alice', 30);
        let runs = 0;
        while ((await board()).retention.nextAt <= LATER && runs < 20) {
            requests = 0;
            await runRetention(worker(), LATER);
            expect(requests).toBeLessThanOrEqual(18);
            runs++;
        }
        expect(runs).toBeGreaterThan(2);
        expect(runs).toBeLessThan(12);
        expect(await ids('boards/b1/channels/c1/messages')).toEqual(['new']);
        for (let i = 0; i < 25; i++) expect(await ids(`boards/b1/channels/x${i}/messages`)).toEqual([]);
        expect(await ids('boards/b1/notes')).toEqual(['new']);
        expect(JSON.parse([...kv.values()][0]).after).toBeUndefined();
    }, 60_000);
});
