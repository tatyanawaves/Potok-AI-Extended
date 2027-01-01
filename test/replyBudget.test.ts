import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { runBotReply, REPLY_DEADLINE_MS, type DoStep } from '../worker/src/botReplies';
import { toFields } from '../worker/src/firestoreRest';

/**
 * A whole server reply with every outgoing request counted: the trial of a
 * bot's code comes last, and the free plan gives a reply fifty requests.
 */
const SELF = 'https://w.test', URL_A = 'https://data.example.org/a.csv', URL_B = 'https://data.example.org/b.data';
const CODE = `text = get("${URL_A}") + get("${URL_B}")\nfig.savefig("result.png")`;
let answer: (url: string, init: any) => Response | Promise<Response>;
const real = globalThis.fetch;
beforeAll(() => { globalThis.fetch = ((url: any, init: any) => Promise.resolve(answer(String(url), init ?? {}))) as typeof fetch; });
afterAll(() => { globalThis.fetch = real; });
afterEach(() => { vi.useRealTimers(); });

const doc = (id: string, data: object) => ({ name: `projects/p/databases/(default)/documents/x/${id}`, fields: toFields(data as any), updateTime: '2027-01-01T00:00:00Z' });

/** As a live model writes: the text at once, then the code bit by bit for a minute and a half. */
const streamed = (message: any): Response => {
    const line = (delta: object) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    return new Response(new ReadableStream({
        async start(to) {
            to.enqueue(line({ content: message.content }));
            const made = message.tool_calls?.[0];
            if (made) {
                to.enqueue(line({ tool_calls: [{ index: 0, id: made.id, type: 'function', function: { name: made.function.name, arguments: '' } }] }));
                const all = made.function.arguments, step = Math.ceil(all.length / 30);
                for (let i = 0; i < all.length; i += step) {
                    await new Promise(r => setTimeout(r, 3000));
                    to.enqueue(line({ tool_calls: [{ index: 0, function: { arguments: all.slice(i, i + step) } }] }));
                }
            }
            to.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            to.close();
        }
    }), { headers: { 'content-type': 'text/event-stream' } });
};

/** Each model is down or plays its script; drafts show through the text before the call. */
const reply = async (code: string, models: Record<string, 'down' | 'works' | 'mute'>, limit = '50', doStep?: DoStep, silentSite = false) => {
    vi.useFakeTimers();
    const spent: string[] = [], tried: any[] = [], posted: string[] = [], asked: any[] = [], toolAnswers: string[] = [], contexts: string[] = [];
    const messages = Array.from({ length: 30 }, (_, i) => ({ authorId: 'u', authorName: 'Анна', channelId: 'c', content: `Сообщение ${i} `.repeat(60), timestamp: i + 1 }));
    messages.push({ authorId: 'u', authorName: 'Анна', channelId: 'c', content: `@Бот посчитай ${URL_A} и ${URL_B}, сохрани result.png`, timestamp: 100 });
    answer = async (url, init) => {
        const path = url.split('?')[0], body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : {};
        spent.push(`${init.method || 'GET'} ${path.split('/documents').pop()}`);
        if (url.includes('openrouter.ai') && path.endsWith('/models')) return Response.json({ data: [{ id: 'third:free', context_length: 128000, supported_parameters: ['tools', 'response_format'] }] });
        if (path.endsWith('/chat/completions')) {
            // Writes the code and then never answers about it.
            if (models[body.model] === 'mute' && String(body.messages[0].content).startsWith('KAGGLE_CODE_REVIEW')) return new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)));
            if (!['works', 'mute'].includes(models[body.model])) return new Response('{"error":{"message":"busy"}}', { status: 503 });
            const first = String(body.messages[0].content);
            const last = body.messages.at(-1);
            let message: any = { content: 'Готово.' };
            if (body.tools) contexts.push(JSON.stringify(body.messages));
            if (first.startsWith('KAGGLE_CODE_REVIEW')) message = { content: '{"problems":[]}' };
            else if (last.role === 'tool') toolAnswers.push(String(last.content));
            else if (body.tools) message = { content: 'Запускаю.', tool_calls: [{ id: '1', type: 'function', function: { name: 'kaggle_run', arguments: JSON.stringify({ title: 'x', code, machine: 'cpu', internet: true }) } }] };
            return body.stream ? streamed(message) : Response.json({ choices: [{ message }], usage: { total_tokens: 1 } });
        }
        if (!url.includes('firestore')) return new Response('1,2\n');
        if (path.endsWith(':runQuery')) return Response.json(body.structuredQuery.from[0].collectionId === 'messages' ? [...messages].reverse().map((m, i) => ({ document: doc(`m${i}`, m) })) : []);
        if (path.endsWith('/entitlements/u')) return Response.json(doc('u', { proUntilMs: Date.now() + 1e9 }));
        if (path.endsWith('/boards/b') && !init.method) return Response.json(doc('b', { members: [{ id: 'bot', name: 'Бот', type: 'bot', role: 'member', addedAt: 0, ownerId: 'u', toolServerUrl: `${SELF}/tools/kaggle?for=bots` }] }));
        if (init.method === 'POST' && path.endsWith('/approvals')) { asked.push(body.fields); return Response.json(doc('a', {})); }
        if (path.includes('/approvals/') && (init.method || 'GET') === 'GET') return Response.json(doc('a', { status: 'pending' }));
        if (init.method === 'POST' && path.endsWith('/messages')) posted.push(body.fields.content.stringValue);
        return (init.method || 'GET') === 'GET' ? new Response('{}', { status: 404 }) : Response.json(doc('x', {}));
    };
    const tools = async (request: Request) => {
        const { id, method, params } = await request.json() as any;
        const said = (text: string) => Response.json({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
        if (method === 'initialize') return Response.json({ jsonrpc: '2.0', id, result: {} });
        if (method === 'tools/list') return Response.json({ jsonrpc: '2.0', id, result: { tools: ['kaggle_run', 'kaggle_peek', 'kaggle_try'].map(name => ({ name })) } });
        if (method !== 'tools/call') return new Response(null, { status: 202 });
        if (params.name === 'kaggle_peek') { await fetch(params.arguments.url); return silentSite ? Response.json({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'the site did not answer (522)' }] } }) : said('1,2'); }
        // As the real one: a sandbox is made, used and deleted.
        if (params.name === 'kaggle_try') { tried.push(params.arguments); for (const step of ['create', 'run', 'delete']) await fetch(`https://e2b.test/${step}`); return said(silentSite ? JSON.stringify({ state: 'unavailable', error: `trial: no access to ${URL_A}`, down: [URL_A] }) : '{"state":"passed","files":["result.png"]}'); }
        return said('Started');
    };
    let outcome: any;
    const running = runBotReply(
        { FIREBASE_PROJECT_ID: 'p', FIREBASE_WEB_API_KEY: 'k', SUBREQUEST_LIMIT: limit } as any,
        { uid: 'u', boardId: 'b', channelId: 'c', channelName: 'c', mentions: ['Бот'], toolPolicy: 'auto', selfOrigin: SELF, settings: { openRouterModel: 'first:free', fallbackModel: 'second:free', language: 'ru' } },
        { apiKey: 'k' }, { get: async () => 't' }, tools, doStep
    ).then(o => { outcome = o; }, e => { outcome = e; });
    for (let i = 0; i < 1300 && outcome === undefined; i++) await vi.advanceTimersByTimeAsync(1000);
    await running;
    return { outcome, spent, tried, posted, toolAnswers, contexts, check: asked[0]?.check ? JSON.parse(asked[0].check.stringValue) : undefined, asked: asked.length };
};

it('keeps enough requests for a trial when the first model is down', async () => {
    const { outcome, spent, tried, posted, check, toolAnswers } = await reply(CODE, { 'second:free': 'works' });
    expect(outcome).toEqual({ ok: true });
    expect(tried).toHaveLength(1);
    expect(check).toMatchObject({ reviewed: true, trial: 'passed' });
    expect(toolAnswers[0]).toContain('not a refusal');
    expect(posted).toEqual(['Готово.']);
    expect(spent.length).toBeLessThanOrEqual(50);
});

it('asks a third model about the code when the person\'s own are silent', async () => {
    const { outcome, check, spent, posted } = await reply(CODE, { 'second:free': 'mute', 'third:free': 'works' });
    expect([outcome, posted]).toEqual([{ ok: true }, ['Готово.']]);
    expect(check).toMatchObject({ reviewed: true, trial: 'passed' });
    expect(spent.length).toBeLessThanOrEqual(50);
});

it('tells the bot and the person that the site with the data is silent', async () => {
    const { outcome, check, contexts } = await reply(CODE, { 'second:free': 'works' }, '50', undefined, true);
    expect(outcome).toEqual({ ok: true });
    expect(contexts[0]).toContain('do not write the script');
    expect(check).toMatchObject({ trial: 'unavailable', down: [URL_A] });
    // Said once, in plain words, and not again as an error of the sandbox.
    expect(check.why).toBeUndefined();
});

it('says so when none are left for a trial', async () => {
    const { outcome, tried, check, posted } = await reply(CODE, { 'second:free': 'works' }, '40');
    expect([outcome, tried, check.trial, posted]).toEqual([{ ok: true }, [], 'nobudget', ['Готово.']]);
});

it('sends unfinished code back and still answers within its requests', async () => {
    const { outcome, asked, spent, posted } = await reply(`rows = get("${URL_A}")\nprint(len(rows))`, { 'second:free': 'works' });
    expect([outcome, asked, posted]).toEqual([{ ok: true }, 0, ['Готово.']]);
    expect(spent.length).toBeLessThanOrEqual(50);
});

it('goes in steps, each on its own, and posts nothing twice when they are replayed', async () => {
    const names: string[] = [];
    let running = 0, nested = 0;
    const result = await reply(CODE, { 'second:free': 'works' }, '50', async (name, work) => {
        names.push(name);
        if (name.endsWith('-post') && running) nested++;
        running++;
        try { await work(); } finally { running--; }
    });
    expect([result.outcome, result.posted, result.tried.length, nested]).toEqual([{ ok: true }, ['Готово.'], 1, 0]);
    for (const part of ['start', 'history', 'summary', 'tools', 'data', 'model', 'trial', 'review', 'ask', 'post', 'finish']) expect(names.some(n => n.endsWith(`-${part}`)), part).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    // After a restart Cloudflare answers for finished steps without running them: the memory is gone.
    const replayed = await reply(CODE, { 'second:free': 'works' }, '50', async () => true);
    expect([replayed.outcome instanceof Error, replayed.posted, replayed.spent]).toEqual([true, [], []]);
});

it('leaves a note when the time is over in the middle of a step', async () => {
    const stuck = await reply(CODE, { 'second:free': 'works' }, '50', async (name, work) => {
        if (name.endsWith('-data')) vi.setSystemTime(Date.now() + REPLY_DEADLINE_MS);
        await work();
    });
    expect(stuck.outcome).toEqual({ ok: false, error: 'deadline' });
    expect(stuck.posted).toHaveLength(1);
    expect(stuck.posted[0]).toContain('20');
});
