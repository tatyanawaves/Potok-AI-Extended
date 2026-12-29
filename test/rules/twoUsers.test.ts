/**
 * Two people, one board, real security rules: Alice owns the board and set up
 * its bot; Bob, a member, calls that bot. The bot runs on Bob's accounts, so
 * every tool call must wait for Bob's yes and say whose bot it is; with no
 * one to ask it gets no tools; and the reply it posts, written from Bob's
 * session, has to pass the rules as the bot with postedBy = Bob.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDocs, collection } from 'firebase/firestore';
import { FirestoreRest, restAgentStore } from '../../worker/src/firestoreRest';
import { runAndPostTurn } from '../../services/runtime/turn';
import { McpClient } from '../../services/mcp';
import { botIdsOf } from '../../services/mentions';
import type { BoardMember } from '../../types';

const PROJECT = 'demo-two-users';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const BOT = '7f0c2d1e-3a4b-4c5d-8e9f-0a1b2c3d4e5f';
const TOOLS = 'https://box.test/mcp';

/** The transport the tool clients below use; a test swaps it for a fake server. */
let mcpFetch = (url: string, init: RequestInit): Promise<Response> => fetch(url, init);
const setMcpFetch = (fn: typeof mcpFetch) => { mcpFetch = fn; };

let env: RulesTestEnvironment;
const realFetch = globalThis.fetch;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: PROJECT,
        firestore: { rules: readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'), host: HOST, port: Number(PORT) }
    });
});
afterAll(async () => { await env?.cleanup(); });

const members: BoardMember[] = [
    { id: 'alice', name: 'Alice', type: 'human', role: 'owner', addedAt: 1 },
    { id: 'bob', name: 'Bob', type: 'human', role: 'member', addedAt: 2 },
    { id: BOT, name: 'Helper', type: 'bot', role: 'member', addedAt: 3, ownerId: 'alice', toolServerUrls: [TOOLS], systemPrompt: 'You help.' }
];

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        for (const uid of ['alice', 'bob']) await setDoc(doc(db, 'entitlements', uid), { proUntilMs: Date.now() + 3600_000 });
        await setDoc(doc(db, 'boards/b1'), { name: 'Team', ownerId: 'alice', members, memberIds: members.map(m => m.id), botIds: botIdsOf(members), createdAt: 1 });
        await setDoc(doc(db, 'boards/b1/channels/c1'), { boardId: 'b1', name: 'general', createdAt: 1 });
        await setDoc(doc(db, 'boards/b1/channels/c1/messages/m1'), {
            boardId: 'b1', channelId: 'c1', authorId: 'bob', postedBy: 'bob', authorName: 'Bob', authorType: 'human',
            content: '@Helper покажи файлы', mentions: ['Helper'], timestamp: Date.now() - 1000
        });
    });
});

afterEach(() => {
    globalThis.fetch = realFetch;
    setMcpFetch((url, init) => fetch(url, init));
});

/** An unsigned token, which the emulator accepts in place of a real one. */
const tokenFor = (uid: string) => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat: now, exp: now + 3600, auth_time: now,
        sub: uid, user_id: uid, firebase: { sign_in_provider: 'custom', identities: {} }
    })}.`;
};

const storeFor = (uid: string) => restAgentStore(
    new FirestoreRest({ projectId: PROJECT, firestoreEmulatorHost: `${HOST}:${PORT}` }, { get: async () => tokenFor(uid) } as any),
    { mcp: new McpClient(async () => undefined, (url, init) => mcpFetch(url, init)), scope: uid }
);

/** The model asks for a shell command once, then answers; Firestore traffic goes through. */
const fakeModel = () => {
    let calls = 0;
    globalThis.fetch = (async (url: any, init?: any) => {
        if (!String(url).includes('/chat/completions')) return realFetch(url, init);
        calls++;
        const message = calls === 1
            ? { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'sandbox_shell', arguments: '{"command":"ls"}' } }] }
            : { content: 'Готово' };
        return Response.json({ choices: [{ message }], usage: { total_tokens: 1 } });
    }) as any;
};

/** A tool server that records what it was asked. */
const fakeTools = () => {
    const ran: string[] = [];
    setMcpFetch(async (_url, init) => {
        const body = JSON.parse(String(init.body));
        if (body.method === 'initialize') return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }), { headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' } });
        if (body.id === undefined) return new Response(null, { status: 202 });
        if (body.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'sandbox_shell', inputSchema: { type: 'object' } }] } });
        ran.push(body.params.name);
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'exit 0\nfile.txt' }] } });
    });
    return ran;
};

const settings = { openRouterKey: 'k', openRouterModel: 'm', dailyRequestLimit: 0 } as any;
const turn = (uid: string, approveTool?: any) => runAndPostTurn({
    store: storeFor(uid), agent: members[2], boardId: 'b1', channelId: 'c1', channelName: 'general', settings, approveTool
});

const posted = async () => {
    let rows: any[] = [];
    await env.withSecurityRulesDisabled(async context => {
        rows = (await getDocs(collection(context.firestore(), 'boards/b1/channels/c1/messages'))).docs.map(d => d.data());
    });
    return rows.filter(r => r.authorId === BOT);
};

describe("Bob calls Alice's bot", () => {
    it('asks Bob before the tool runs, saying the bot is not his, and posts the reply as the bot via Bob', async () => {
        fakeModel();
        const ran = fakeTools();
        const asked: any[] = [];
        const outcome = await turn('bob', async (...args: any[]) => { asked.push(args); return true; });

        expect(outcome.ok).toBe(true);
        expect(asked).toHaveLength(1);
        expect(asked[0][1]).toBe('sandbox_shell');
        expect(asked[0][3]).toBe('foreign');
        expect(ran).toEqual(['sandbox_shell']);

        const [reply] = await posted();
        expect(reply.content).toBe('Готово');
        expect(reply.postedBy).toBe('bob');
    });

    it('does not run the tool when Bob says no', async () => {
        fakeModel();
        const ran = fakeTools();
        await turn('bob', async () => false);
        expect(ran).toEqual([]);
    });

    it('gets no tools at all when no one can approve, as on the server', async () => {
        fakeModel();
        const ran = fakeTools();
        const outcome = await turn('bob');
        expect(outcome.ok).toBe(true);
        expect(ran).toEqual([]);
    });

    it("runs Alice's own bot for Alice without asking", async () => {
        fakeModel();
        const ran = fakeTools();
        const approve = vi.fn(async () => true);
        await turn('alice', approve);
        expect(approve).not.toHaveBeenCalled();
        expect(ran).toEqual(['sandbox_shell']);
        const [reply] = await posted();
        expect(reply.postedBy).toBe('alice');
    });
});

describe('tool requests and drafts from the server', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();

    it('lets only the person asked see and answer a tool request, and only its status', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc } = await import('firebase/firestore');
        const request = { requestedBy: 'bob', bot: 'Helper', tool: 'sandbox_shell', args: '{}', status: 'pending', createdAt: 1 };

        await assertFails(setDoc(doc(as('alice'), 'boards/b1/approvals/a0'), request));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/approvals/a0'), { ...request, status: 'allowed' }));
        await assertSucceeds(setDoc(doc(as('bob'), 'boards/b1/approvals/a1'), request));

        await assertFails(getDoc(doc(as('alice'), 'boards/b1/approvals/a1')));
        await assertSucceeds(getDoc(doc(as('bob'), 'boards/b1/approvals/a1')));

        await assertFails(updateDoc(doc(as('alice'), 'boards/b1/approvals/a1'), { status: 'allowed' }));
        await assertFails(updateDoc(doc(as('bob'), 'boards/b1/approvals/a1'), { tool: 'delete_everything' }));
        await assertFails(updateDoc(doc(as('bob'), 'boards/b1/approvals/a1'), { status: 'maybe' }));
        await assertSucceeds(updateDoc(doc(as('bob'), 'boards/b1/approvals/a1'), { status: 'allowed' }));
    });

    it('takes drafts only for the board\'s bots, signed by the writer', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc } = await import('firebase/firestore');
        const draft = (postedBy: string) => ({ botName: 'Helper', text: 'Пишу…', postedBy, updatedAt: 1 });

        await assertSucceeds(setDoc(doc(as('bob'), `boards/b1/channels/c1/drafts/${BOT}`), draft('bob')));
        await assertFails(setDoc(doc(as('bob'), `boards/b1/channels/c1/drafts/${BOT}`), draft('alice')));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/channels/c1/drafts/alice'), draft('bob')));
        await assertFails(setDoc(doc(as('stranger'), `boards/b1/channels/c1/drafts/${BOT}`), draft('stranger')));
        await assertSucceeds(getDoc(doc(as('alice'), `boards/b1/channels/c1/drafts/${BOT}`)));
        await assertFails(getDoc(doc(as('stranger'), `boards/b1/channels/c1/drafts/${BOT}`)));
    });
});

describe('mention notices', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const notice = (from: string, boardId = 'b1') => ({ from, fromName: 'X', boardId, boardName: 'Team', channelId: 'c1', channelName: 'general', text: '@Bob глянь', createdAt: 1, read: false });

    it('lets a member notify another member of the same board, in their own name only', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { addDoc, collection } = await import('firebase/firestore');
        await assertSucceeds(addDoc(collection(as('alice'), 'users/bob/notifications'), notice('alice')));
        await assertFails(addDoc(collection(as('alice'), 'users/bob/notifications'), notice('bob')));
        await assertFails(addDoc(collection(as('alice'), 'users/stranger/notifications'), notice('alice')));
        await assertFails(addDoc(collection(as('stranger'), 'users/bob/notifications'), notice('stranger')));
        await assertFails(addDoc(collection(as('alice'), 'users/bob/notifications'), { ...notice('alice'), read: true }));
    });

    it('lets only the person read their notices and only mark them read', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc } = await import('firebase/firestore');
        await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'users/bob/notifications/n1'), notice('alice')); });
        await assertFails(getDoc(doc(as('alice'), 'users/bob/notifications/n1')));
        await assertSucceeds(getDoc(doc(as('bob'), 'users/bob/notifications/n1')));
        await assertFails(updateDoc(doc(as('bob'), 'users/bob/notifications/n1'), { text: 'changed' }));
        await assertSucceeds(updateDoc(doc(as('bob'), 'users/bob/notifications/n1'), { read: true }));
    });
});

describe('schedules', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const schedule = (createdBy: string, extra: Record<string, unknown> = {}) => ({
        bot: 'Helper', text: 'сводка новостей', time: '09:00', days: [1, 2, 3, 4, 5], tz: 'Asia/Almaty',
        channelId: 'c1', channelName: 'general', createdBy, createdByName: 'X', enabled: true, createdAt: 1, ...extra
    });

    it('lets a member schedule in their own name, with a sane time', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        await assertSucceeds(setDoc(doc(as('bob'), 'boards/b1/schedules/s1'), schedule('bob')));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/schedules/s2'), schedule('alice')));
        await assertFails(setDoc(doc(as('stranger'), 'boards/b1/schedules/s3'), schedule('stranger')));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/schedules/s4'), schedule('bob', { time: '25:00' })));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/schedules/s5'), schedule('bob', { text: '' })));
    });

    it('lets only the creator change it, and the creator or the owner remove it', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc, deleteDoc } = await import('firebase/firestore');
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), 'boards/b1/schedules/s1'), schedule('bob'));
            await setDoc(doc(c.firestore(), 'boards/b1/schedules/s2'), schedule('bob'));
        });
        await assertSucceeds(getDoc(doc(as('alice'), 'boards/b1/schedules/s1')));
        await assertFails(getDoc(doc(as('stranger'), 'boards/b1/schedules/s1')));
        await assertFails(updateDoc(doc(as('alice'), 'boards/b1/schedules/s1'), { text: 'чужое' }));
        await assertSucceeds(updateDoc(doc(as('bob'), 'boards/b1/schedules/s1'), { enabled: false }));
        await assertFails(updateDoc(doc(as('bob'), 'boards/b1/schedules/s1'), { createdBy: 'alice' }));
        await assertSucceeds(deleteDoc(doc(as('alice'), 'boards/b1/schedules/s1')));
        await assertSucceeds(deleteDoc(doc(as('bob'), 'boards/b1/schedules/s2')));
    });
});

describe('knowledge base', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const passage = (addedBy: string, extra: Record<string, unknown> = {}) => ({
        docId: 'd1', title: 'Регламент', index: 1, text: 'Отпуск — 28 дней.', author: 'Регламент', addedBy, createdAt: 1, ...extra
    });

    it('lets members add documents in their own name, within size', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        await assertSucceeds(setDoc(doc(as('bob'), 'boards/b1/knowledge/d1'), { title: 'Регламент', chunks: 1, chars: 17, addedBy: 'bob', addedByName: 'Bob', createdAt: 1 }));
        await assertSucceeds(setDoc(doc(as('bob'), 'boards/b1/kbChunks/d1-1'), passage('bob')));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/kbChunks/d1-2'), passage('alice')));
        await assertFails(setDoc(doc(as('stranger'), 'boards/b1/kbChunks/d1-3'), passage('stranger')));
        await assertFails(setDoc(doc(as('bob'), 'boards/b1/kbChunks/d1-4'), passage('bob', { text: 'x'.repeat(4001) })));
    });

    it('lets any member fill in a vector but change nothing else; uploader or owner removes', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc, deleteDoc } = await import('firebase/firestore');
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), 'boards/b1/kbChunks/d1-1'), passage('bob'));
            await setDoc(doc(c.firestore(), 'boards/b1/kbChunks/d1-2'), passage('bob'));
        });
        await assertSucceeds(getDoc(doc(as('alice'), 'boards/b1/kbChunks/d1-1')));
        await assertFails(getDoc(doc(as('stranger'), 'boards/b1/kbChunks/d1-1')));
        await assertSucceeds(updateDoc(doc(as('alice'), 'boards/b1/kbChunks/d1-1'), { embedding: 'AAAA', embeddingModel: 'm' }));
        await assertFails(updateDoc(doc(as('alice'), 'boards/b1/kbChunks/d1-1'), { text: 'Отпуск — 90 дней.' }));
        await assertSucceeds(deleteDoc(doc(as('alice'), 'boards/b1/kbChunks/d1-1')));
        await assertSucceeds(deleteDoc(doc(as('bob'), 'boards/b1/kbChunks/d1-2')));
    });
});

describe('library and decisions for bots', () => {
    it('are read as the member who runs the bot, and by no one else', async () => {
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), 'boards/b1/papers/p'), { title: 'Sleep', authors: [], note: 'n', createdAt: 1 });
            await setDoc(doc(c.firestore(), 'boards/b1/decisions/e_1'), { entry: 'e', version: 1, decision: 'd', reason: '', hypothesis: '', method: '', withdrawn: false, byName: 'A', at: new Date(1e12) });
        });
        const found = await storeFor('bob').loadResearch!('b1');
        expect(found.papers).toMatchObject([{ id: 'p', title: 'Sleep' }]);
        expect(found.decisions).toMatchObject([{ decision: 'd', at: 1e12 }]);
        const latest = await storeFor('bob').loadResearch!('b1', { papers: 1, decisions: 1 });
        expect([latest.papers.length, latest.decisions[0]?.decision]).toEqual([1, 'd']);
        await expect(storeFor('mallory').loadResearch!('b1')).rejects.toThrow();
    });
});

describe('calculations', () => {
    it('keeps versions as they are, and lets others add only their own check', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { deleteDoc, getDoc, serverTimestamp, updateDoc, writeBatch } = await import('firebase/firestore');
        const as = (uid: string) => env.authenticatedContext(uid).firestore();
        const entry = 'abcdefghij', at = (v: number) => `boards/b1/calculations/${entry}_${v}`, data = `boards/b1/calcData/${entry}_hash`;
        const put = (uid: string, version: number, more: Record<string, unknown> = {}, withData = version === 1) => {
            const db = as(uid), batch = writeBatch(db as any);
            if (withData) batch.set(doc(db, data) as any, { text: 'x\n1', by: uid, at: serverTimestamp() });
            batch.set(doc(db, at(version)) as any, {
                entry, version, title: 'T', stated: '1', formula: 'mean(x)', note: '', dataId: 'hash', dataName: 'd.csv', result: 1, engine: 1,
                by: uid, byName: 'N', at: serverTimestamp(), checks: {}, ...more
            });
            return batch.commit();
        };
        await assertFails(put('mallory', 1));
        await assertFails(put('bob', 1, { by: 'alice' }));
        await assertFails(put('bob', 1, { result: '1' }));
        await assertFails(put('bob', 1, { formula: '' }));
        await assertFails(put('bob', 1, { checks: { alice: { name: 'A', at: 1, result: 1 } } }));
        await assertFails(put('bob', 1, {}, false));
        await assertFails(put('bob', 1, { chart: 'x'.repeat(1001) }));
        await assertFails(put('bob', 1, { chart: { kind: 'points' } }));
        await assertSucceeds(put('bob', 1));
        await assertFails(put('alice', 1, {}, false));
        await assertFails(put('alice', 3));
        await assertSucceeds(put('alice', 2, { formula: 'sum(x)', chart: '{"kind":"histogram","x":"x"}' }));

        const check = (uid: string, who = uid, more: Record<string, unknown> = {}) =>
            updateDoc(doc(as(uid), at(1)), { [`checks.${who}`]: { name: 'N', at: serverTimestamp(), result: 1.5 }, ...more });
        await assertFails(check('bob'));
        await assertFails(check('alice', 'carol'));
        await assertFails(check('alice', 'alice', { result: 2 }));
        await assertFails(check('mallory'));
        await assertSucceeds(check('alice'));
        await assertSucceeds(check('alice'));

        await assertFails(getDoc(doc(as('mallory'), data)));
        await assertFails(updateDoc(doc(as('bob'), data), { text: 'y' }));
        await assertFails(deleteDoc(doc(as('bob'), data)));
        await assertFails(deleteDoc(doc(as('bob'), at(1))));
        for (const path of [data, at(1), at(2)]) await assertSucceeds(deleteDoc(doc(as('alice'), path)));
    });
});

describe('decision log', () => {
    it('keeps every version: written once, dated by the server, erased by the owner only', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc, deleteDoc, serverTimestamp } = await import('firebase/firestore');
        const source = { channelId: 'c', messageId: 'm', threadId: 'm', authorName: 'A', at: 1 };
        const put = (as: string, version: number, extra: Record<string, unknown> = {}, id = `abcdefghij_${version}`) =>
            setDoc(doc(env.authenticatedContext(as).firestore(), `boards/b1/decisions/${id}`), {
                entry: 'abcdefghij', version, decision: 'Берём метод Б', reason: '', hypothesis: '', method: '', withdrawn: false,
                source, by: as, byName: 'X', at: serverTimestamp(), ...extra
            });
        await assertFails(put('stranger', 1));
        await assertFails(put('bob', 1, { by: 'alice' }));
        await assertFails(put('bob', 1, { at: new Date(2020, 1, 1) }));
        await assertFails(put('bob', 1, { decision: '' }));
        await assertFails(put('bob', 2));
        await assertFails(put('bob', 1, {}, 'abcdefghij_7'));
        await assertSucceeds(put('bob', 1));
        await assertFails(put('alice', 1, { decision: 'Подмена' }));
        await assertFails(put('alice', 3));
        await assertFails(put('alice', 2, { source: null }));
        await assertSucceeds(put('alice', 2, { withdrawn: true }));
        const first = 'boards/b1/decisions/abcdefghij_1';
        await assertFails(getDoc(doc(env.authenticatedContext('stranger').firestore(), first)));
        await assertFails(updateDoc(doc(env.authenticatedContext('bob').firestore(), first), { decision: 'Иначе' }));
        await assertFails(deleteDoc(doc(env.authenticatedContext('bob').firestore(), first)));
        await assertSucceeds(deleteDoc(doc(env.authenticatedContext('alice').firestore(), first)));
    });
});

describe('papers', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const paper = (addedBy: string, extra: Record<string, unknown> = {}) => ({
        title: 'Статья', authors: ['Иванова, А.'], note: '', docId: '', readBy: [], addedBy, addedByName: 'X', createdAt: 1, ...extra
    });
    const at = 'boards/b1/papers/p1';

    it('belong to the board; a member marks only their own reading', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc, deleteDoc, arrayUnion, arrayRemove } = await import('firebase/firestore');
        await assertFails(setDoc(doc(as('stranger'), at), paper('stranger')));
        await assertFails(setDoc(doc(as('bob'), at), paper('alice')));
        await assertFails(setDoc(doc(as('bob'), at), paper('bob', { readBy: ['alice'] })));
        await assertFails(setDoc(doc(as('bob'), at), paper('bob', { url: 'javascript:alert(1)' })));
        await assertSucceeds(setDoc(doc(as('alice'), at), paper('alice', { url: 'https://example.org/' })));
        await assertFails(getDoc(doc(as('stranger'), at)));
        await assertSucceeds(updateDoc(doc(as('bob'), at), { readBy: arrayUnion('bob') }));
        await assertFails(updateDoc(doc(as('bob'), at), { readBy: arrayUnion('alice') }));
        await assertSucceeds(updateDoc(doc(as('alice'), at), { readBy: arrayUnion('alice') }));
        await assertFails(updateDoc(doc(as('bob'), at), { readBy: arrayRemove('alice') }));
        await assertSucceeds(updateDoc(doc(as('bob'), at), { readBy: arrayRemove('bob') }));
        await assertSucceeds(updateDoc(doc(as('bob'), at), { note: 'общая' }));
        await assertFails(updateDoc(doc(as('bob'), at), { note: 'x'.repeat(4001) }));
        await assertFails(updateDoc(doc(as('bob'), at), { title: 'Другая' }));
        await assertFails(deleteDoc(doc(as('bob'), at)));
        await assertSucceeds(deleteDoc(doc(as('alice'), at)));
    });
});

describe('blind labelling', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const at = 'boards/b1/labelings/s1';

    it('keeps labels apart until both hand them in, then freezes them', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, arrayUnion } = await import('firebase/firestore');
        const { eraseLabeling } = await import('../../services/boardCleanup');
        await env.withSecurityRulesDisabled(async c => {
            const all = [...members, { id: 'carol', name: 'Carol', type: 'human', role: 'member', addedAt: 4 }];
            await setDoc(doc(c.firestore(), 'boards/b1'), { name: 'Team', ownerId: 'alice', members: all, memberIds: all.map(m => m.id), botIds: [BOT], createdAt: 1 });
        });
        const create = (uid: string, extra: Record<string, unknown> = {}, items = ['x', 'y']) => {
            const db = as(uid);
            const batch = writeBatch(db as any);
            batch.set(doc(db, at), {
                title: 'T', instructions: '', categories: ['a', 'b'], count: 2, raters: ['alice', 'bob'], raterNames: ['A', 'B'],
                done: [], createdBy: uid, createdByName: 'X', createdAt: serverTimestamp(), ...extra
            });
            batch.set(doc(db, `${at}/content/items`), { items });
            return batch.commit();
        };
        await assertFails(create('stranger'));
        await assertFails(create('bob', { raters: ['bob', 'bob'] }));
        await assertFails(create('bob', { raters: ['bob', 'stranger'] }));
        await assertFails(create('bob', { done: ['alice'] }));
        await assertFails(create('bob', {}, ['x']));
        await assertSucceeds(create('bob'));
        await assertFails(setDoc(doc(as('bob'), `${at}/content/items`), { items: ['z', 'z'] }));
        await assertFails(updateDoc(doc(as('bob'), at), { categories: ['b', 'a'] }));

        const labels = (uid: string, whose: string) => doc(as(uid), `${at}/labels/${whose}`);
        const handIn = (uid: string, list: number[]) => {
            const db = as(uid);
            const batch = writeBatch(db as any);
            batch.set(doc(db, `${at}/labels/${uid}`), { labels: list });
            batch.update(doc(db, at), { done: arrayUnion(uid) });
            return batch.commit();
        };
        await assertSucceeds(setDoc(labels('alice', 'alice'), { labels: [0, -1] }));
        await assertSucceeds(getDoc(labels('alice', 'alice')));
        for (const bad of [[0], [0, 2], [0, -2], [0, 'a']]) await assertFails(setDoc(labels('alice', 'alice'), { labels: bad }));
        await assertFails(setDoc(labels('alice', 'bob'), { labels: [0, 0] }));
        await assertFails(setDoc(labels('carol', 'carol'), { labels: [0, 0] }));
        for (const uid of ['bob', 'carol']) await assertFails(getDoc(labels(uid, 'alice')));
        await assertFails(handIn('alice', [0, -1]));
        await assertFails(updateDoc(doc(as('alice'), at), { done: ['alice', 'bob'] }));
        await assertSucceeds(handIn('alice', [0, 1]));

        // One is done: still blind both ways, and the finished labels are frozen.
        await assertFails(getDoc(labels('bob', 'alice')));
        await assertFails(getDoc(labels('alice', 'bob')));
        await assertFails(getDocs(collection(as('alice'), `${at}/labels`)));
        await assertFails(setDoc(labels('alice', 'alice'), { labels: [1, 1] }));
        await assertFails(updateDoc(doc(as('alice'), at), { done: [] }));
        await assertFails(setDoc(labels('alice', 'final'), { labels: { 1: 0 } }));
        await assertSucceeds(handIn('bob', [0, 0]));

        await assertSucceeds(getDoc(labels('alice', 'bob')));
        await assertSucceeds(getDocs(collection(as('carol'), `${at}/labels`)));
        await assertFails(getDoc(labels('stranger', 'bob')));
        await assertFails(setDoc(labels('bob', 'bob'), { labels: [0, 1] }));
        await assertSucceeds(setDoc(labels('bob', 'final'), { labels: { 1: 0 } }, { merge: true }));
        await assertFails(setDoc(labels('bob', 'final'), { labels: { 1: 5 } }, { merge: true }));
        await assertFails(setDoc(labels('carol', 'final'), { labels: { 1: 1 } }, { merge: true }));

        await assertFails(deleteDoc(labels('carol', 'bob')));
        await assertFails(deleteDoc(doc(as('carol'), at)));
        await assertSucceeds(eraseLabeling(as('alice') as any, 'b1', 's1', ['alice', 'bob']));
    });

    it('lets a third person settle a review stage, until the next one begins', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { writeBatch, serverTimestamp } = await import('firebase/firestore');
        const all = [...members, { id: 'carol', name: 'Carol', type: 'human', role: 'member', addedAt: 4 }];
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), 'boards/b1'), { name: 'Team', ownerId: 'alice', members: all, memberIds: all.map(m => m.id), botIds: [BOT], createdAt: 1 });
        });
        const screen = { stage: 1, judge: 'carol', judgeName: 'C', sources: [{ name: 'PubMed', count: 3 }], duplicates: 1, reasons: ['r'] };
        const put = (batch: any, db: any, id: string, more: Record<string, unknown> = {}, count = 2) => {
            batch.set(doc(db, `boards/b1/labelings/${id}`), {
                title: 'T', instructions: '', categories: ['in', 'out'], count, raters: ['alice', 'bob'], raterNames: ['A', 'B'],
                done: [], createdBy: 'bob', createdByName: 'X', createdAt: serverTimestamp(), screen, ...more
            });
            batch.set(doc(db, `boards/b1/labelings/${id}/content/items`), { items: [{ title: 'p' }] });
            if (count > 1) batch.set(doc(db, `boards/b1/labelings/${id}/content/items1`), { items: [{ title: 'q' }] });
        };
        const create = (more: Record<string, unknown> = {}, count = 2) => {
            const db = as('bob'), batch = writeBatch(db as any);
            put(batch, db, 's1', more, count);
            return batch.commit();
        };
        await assertFails(create({ screen: { ...screen, judge: 'alice' } }));
        await assertFails(create({ screen: { ...screen, judge: 'stranger' } }));
        await assertFails(create({ screen: { ...screen, extra: 1 } }));
        await assertFails(create({}, 2001));
        await assertSucceeds(create());

        const final = (uid: string, c: number) => setDoc(doc(as(uid), `${at}/labels/final`), { labels: { 1: c } }, { merge: true });
        const begin = (uid: string) => {
            const db = as(uid), batch = writeBatch(db as any);
            put(batch, db, 's2', { createdBy: uid, screen: { ...screen, stage: 2 } }, 1);
            batch.update(doc(db, at), { next: 's2' });
            return batch.commit();
        };
        await assertFails(final('carol', 0));
        await assertFails(begin('bob'));
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), at), { done: ['alice', 'bob'] }, { merge: true });
            for (const uid of ['alice', 'bob']) await setDoc(doc(c.firestore(), `${at}/labels/${uid}`), { labels: [0, uid === 'bob' ? 1 : 0] });
        });
        for (const uid of ['alice', 'bob']) await assertFails(final(uid, 0));
        await assertSucceeds(final('carol', 0));
        await assertFails(begin('carol'));
        await assertSucceeds(begin('bob'));
        await assertFails(final('carol', 1));
        await assertFails(begin('bob'));
    });

    it('takes the number of studies only for a finished second stage', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { deleteField, updateDoc } = await import('firebase/firestore');
        const put = (stage: number, done: string[]) => env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), at), {
            title: 'T', instructions: '', categories: ['in', 'out'], count: 3, raters: ['alice', 'bob'], raterNames: ['A', 'B'], done, createdBy: 'bob', createdByName: 'X', createdAt: 1,
            screen: { stage, judge: '', judgeName: '', sources: [], duplicates: 0, reasons: ['r'] }
        }) as Promise<void>);
        const say = (studies: unknown, more = {}) => updateDoc(doc(as('bob'), at), { studies, ...more } as any);
        await put(1, ['alice', 'bob']);
        await assertFails(say(2));
        await put(2, ['alice']);
        await assertFails(say(2));
        await put(2, ['alice', 'bob']);
        for (const wrong of [4, -1, '2']) await assertFails(say(wrong));
        await assertFails(say(2, { title: 'x' }));
        await assertSucceeds(say(2));
        await assertSucceeds(say(deleteField()));
    });

    it('lets the team write data out of a finished second stage only', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, deleteDoc, serverTimestamp } = await import('firebase/firestore');
        const { eraseLabeling } = await import('../../services/boardCleanup');
        const all = [...members, { id: 'carol', name: 'Carol', type: 'human', role: 'member', addedAt: 4 }];
        const put = (stage: number, done: string[]) => env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), 'boards/b1'), { name: 'Team', ownerId: 'alice', members: all, memberIds: all.map(m => m.id), botIds: [BOT], createdAt: 1 });
            await setDoc(doc(c.firestore(), at), {
                title: 'T', categories: ['in', 'out'], count: 3, raters: ['alice', 'bob'], raterNames: ['A', 'B'], done, createdBy: 'bob', createdAt: 1, screen: { stage, judge: '' }
            });
        });
        const c1 = 'aaaaaaaaaaaa', c2 = 'bbbbbbbbbbbb';
        const columns = (uid: string, n = 2) => setDoc(doc(as(uid), `${at}/extraction/columns`), { columns: Array.from({ length: n }, () => ({ id: c1, name: 'N' })) });
        const cell = (uid: string, more: Record<string, unknown> = {}, column = c1, row = 'r0', value: unknown = { text: '40', where: 'p. 2' }) =>
            setDoc(doc(as(uid), `${at}/extraction/${row}`), { cells: { [column]: value }, last: column, by: uid, byName: 'X', at: serverTimestamp(), ...more }, { merge: true });

        for (const [stage, done] of [[1, ['alice', 'bob']], [2, ['alice']]] as const) {
            await put(stage, [...done]);
            await assertFails(columns('bob'));
            await assertFails(cell('bob'));
        }
        await put(2, ['alice', 'bob']);
        for (const uid of ['carol', 'stranger']) await assertFails(columns(uid));
        for (const n of [0, 21]) await assertFails(columns('bob', n));
        await assertSucceeds(columns('bob'));

        await assertFails(cell('stranger'));
        await assertFails(cell('carol', { by: 'bob' }));
        await assertFails(cell('carol', { at: 1 }));
        await assertFails(cell('carol', { extra: 1 }));
        await assertFails(cell('carol', {}, c1, 'r3'));
        await assertFails(cell('carol', {}, c1, 'other'));
        for (const bad of ['x', { text: 'x'.repeat(2001), where: '' }, { text: 1, where: '' }]) await assertFails(cell('carol', {}, c1, 'r0', bad));
        await assertSucceeds(cell('carol'));
        await assertSucceeds(cell('bob', {}, c2));
        // A write under one name cannot carry a change to another cell.
        await assertFails(cell('bob', { cells: { [c1]: { text: 'changed' }, [c2]: { text: '1', where: '' } } }, c2));
        const row = await assertSucceeds(getDoc(doc(as('alice'), `${at}/extraction/r0`)));
        expect(row.data()!.cells).toEqual({ [c1]: { text: '40', where: 'p. 2' }, [c2]: { text: '40', where: 'p. 2' } });
        await assertFails(getDoc(doc(as('stranger'), `${at}/extraction/r0`)));

        await assertFails(deleteDoc(doc(as('carol'), `${at}/extraction/r0`)));
        await assertSucceeds(eraseLabeling(as('bob') as any, 'b1', 's1', ['alice', 'bob']));
        await env.withSecurityRulesDisabled(async c => expect((await getDocs(collection(c.firestore(), `${at}/extraction`))).size).toBe(0));
    });

    it('holds a review of 2000 papers with abstracts', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { writeBatch, serverTimestamp, arrayUnion } = await import('firebase/firestore');
        const { inParts, MAX_RECORDS_BYTES } = await import('../../services/screeningCore');
        const papers = Array.from({ length: 2000 }, (_, i) => ({ title: `Paper ${i}`, authors: ['Smith, J'], abstract: 'a'.repeat(3900) }));
        expect(JSON.stringify(papers).length).toBeGreaterThan(MAX_RECORDS_BYTES * 0.95);
        const db = as('bob'), batch = writeBatch(db as any);
        batch.set(doc(db, at), {
            title: 'T', instructions: '', categories: ['in', 'out'], count: 2000, raters: ['alice', 'bob'], raterNames: ['A', 'B'], done: [], createdBy: 'bob', createdByName: 'X',
            createdAt: serverTimestamp(), screen: { stage: 1, judge: '', judgeName: '', sources: [], duplicates: 0, reasons: ['r'] }
        });
        inParts(papers).forEach((items, i) => batch.set(doc(db, `${at}/content/items${i || ''}`), { items }));
        await assertSucceeds(batch.commit());
        const labels = Array(2000).fill(1);
        await assertFails(setDoc(doc(db, `${at}/labels/bob`), { labels: [...labels.slice(1), 7] }));
        const done = writeBatch(db as any);
        done.set(doc(db, `${at}/labels/bob`), { labels });
        done.update(doc(db, at), { done: arrayUnion('bob') });
        await assertSucceeds(done.commit());
    });

    it('can be erased by the board owner while still blind', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { eraseLabeling } = await import('../../services/boardCleanup');
        await env.withSecurityRulesDisabled(async c => {
            await setDoc(doc(c.firestore(), at), { raters: ['alice', 'bob'], done: [], createdBy: 'alice', categories: ['a', 'b'], count: 1 });
            await setDoc(doc(c.firestore(), `${at}/labels/bob`), { labels: [0] });
        });
        await assertFails(eraseLabeling(as('bob') as any, 'b1', 's1', ['alice', 'bob']));
        await assertSucceeds(eraseLabeling(as('alice') as any, 'b1', 's1', ['alice', 'bob']));
        await env.withSecurityRulesDisabled(async c => expect((await getDocs(collection(c.firestore(), `${at}/labels`))).size).toBe(0));
    });
});

describe('document analyses', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const analysis = (createdBy: string, extra: Record<string, unknown> = {}) => ({
        docId: 'd1', title: 'Статья', summary: 'О чём', findings: [], read: 1, total: 1, model: 'm',
        createdBy, createdByName: 'X', createdAt: 1, ...extra
    });
    const at = 'boards/b1/analyses/d1';

    it('are written by Pro members for a document that exists, and read by the board only', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, deleteDoc } = await import('firebase/firestore');
        await env.withSecurityRulesDisabled(async c => {
            const pro = { proUntilMs: Date.now() + 3600_000 };
            for (const uid of ['alice', 'stranger']) await setDoc(doc(c.firestore(), 'entitlements', uid), pro);
            await deleteDoc(doc(c.firestore(), 'entitlements/bob'));
            await setDoc(doc(c.firestore(), 'boards/b1/knowledge/d1'), { title: 'Статья', addedBy: 'bob' });
        });
        await assertFails(setDoc(doc(as('stranger'), at), analysis('stranger')));
        await assertFails(setDoc(doc(as('bob'), at), analysis('bob')));
        await assertFails(setDoc(doc(as('alice'), at), analysis('bob')));
        await assertFails(setDoc(doc(as('alice'), at), analysis('alice', { summary: 'x'.repeat(4001) })));
        await assertFails(setDoc(doc(as('alice'), 'boards/b1/analyses/none'), analysis('alice', { docId: 'none' })));
        await assertSucceeds(setDoc(doc(as('alice'), at), analysis('alice')));
        await assertSucceeds(getDoc(doc(as('bob'), at)));
        await assertFails(getDoc(doc(as('stranger'), at)));
        await assertFails(deleteDoc(doc(as('stranger'), at)));
        // Bob uploaded the document, so its analysis goes when he removes it.
        await assertSucceeds(deleteDoc(doc(as('bob'), at)));
    });
});

describe('scheduled posts', () => {
    const as = (uid: string) => env.authenticatedContext(uid).firestore();
    const post = (authorId: string, extra: Record<string, unknown> = {}) => ({ content: 'Пост на завтра', authorId, authorName: 'Bob', publishAt: Date.now() + 3600_000, createdAt: 1, ...extra });

    it('stay private to their author until published', async () => {
        const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
        const { getDoc, deleteDoc } = await import('firebase/firestore');
        await assertSucceeds(setDoc(doc(as('bob'), 'users/bob/scheduledPosts/p1'), post('bob')));
        await assertFails(setDoc(doc(as('alice'), 'users/bob/scheduledPosts/p2'), post('alice')));
        await assertFails(setDoc(doc(as('bob'), 'users/bob/scheduledPosts/p3'), post('alice')));
        await assertFails(setDoc(doc(as('bob'), 'users/bob/scheduledPosts/p4'), post('bob', { content: 'x'.repeat(1001) })));
        await assertFails(getDoc(doc(as('alice'), 'users/bob/scheduledPosts/p1')));
        await assertSucceeds(getDoc(doc(as('bob'), 'users/bob/scheduledPosts/p1')));
        await assertFails(deleteDoc(doc(as('alice'), 'users/bob/scheduledPosts/p1')));
        await assertSucceeds(deleteDoc(doc(as('bob'), 'users/bob/scheduledPosts/p1')));
    });
});
