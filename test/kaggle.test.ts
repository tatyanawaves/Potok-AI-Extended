import { afterEach, describe, expect, it, vi } from 'vitest';
import { datasetsOf, hoursOf, logText, notebookOf, quotaOf, stateOf } from '../services/kaggleCore';
import { CODE_PAGE, KAGGLE, handleKaggle, kaggleTools } from '../worker/src/kaggle';
import { handleConnectedMcp } from '../worker/src/oauthConnect';

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** Kaggle answers as an event stream with JSON inside the text. */
const said = (body: unknown, isError = false) => new Response(
    `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body, null, 2) }], isError } })}\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } });

const RUN = { id: 'abc12345', title: 'Опыт', code: 'print(1)', notebook: false, machine: 'gpu', minutes: 30, internet: false, datasets: ['uciml/iris'] };

/** A stand-in for Kaggle with one account per sign-in code, and the calls it got. */
const world = (tools: Record<string, (request: any) => Response> = {}) => {
    const kept = new Map<string, string>();
    const env = {
        TASK_SEALING_SECRET: 'test',
        CONNECTOR_TOKENS: { get: async (k: string) => kept.get(k) ?? null, put: async (k: string, v: string) => { kept.set(k, v); }, delete: async (k: string) => { kept.delete(k); } }
    };
    const calls: Array<{ tool: string, request: any, token: string | null }> = [];
    const visited: Array<{ url: string, token: string | null }> = [];
    vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
        const url = String(input);
        const token = new Headers(init.headers).get('Authorization');
        visited.push({ url, token });
        if (url.endsWith('/.well-known/oauth-protected-resource/mcp')) return json({ authorization_servers: ['https://www.kaggle.com/'], scopes_supported: ['resources.admin:*'] });
        if (url === 'https://www.kaggle.com/.well-known/oauth-authorization-server') return json({
            authorization_endpoint: 'https://www.kaggle.com/api/v1/oauth2/authorize', token_endpoint: 'https://www.kaggle.com/api/v1/oauth2/token',
            registration_endpoint: 'https://www.kaggle.com/api/v1/oauth2/register'
        });
        if (url.endsWith('/oauth2/register')) {
            // The way Kaggle does it: the id is the name, and only a local address can be registered.
            const asked = JSON.parse(init.body);
            if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(asked.redirect_uris[0])) return json({ error: { code: 400, message: 'Redirect uri must be a localhost uri' } }, 400);
            return json({ client_id: asked.client_name.toLowerCase().replace(/ /g, '-') });
        }
        if (url.endsWith('/oauth2/token')) {
            const code = new URLSearchParams(init.body).get('code');
            if (code === 'wrong') return json({ error: { code: 400, message: 'invalid code' } }, 400);
            return json({ access_token: `token-${code}`, refresh_token: 'r', expires_in: 3600, username: code });
        }
        if (url === KAGGLE) {
            const { params } = JSON.parse(init.body);
            calls.push({ tool: params.name, request: params.arguments.request, token });
            return tools[params.name] ? tools[params.name](params.arguments.request) : said('Unknown tool', true);
        }
        if (url.startsWith('https://www.kaggleusercontent.com/')) return new Response('a,b\n1,2\n');
        return new Response('', { status: 404 });
    });
    const ask = async (uid: string, action: string, body: object = {}) => {
        const response = await handleKaggle(new Request('https://w.test/kaggle', { method: 'POST', body: JSON.stringify({ action, board: 'board1', ...body }) }), env, uid, json, {});
        return { status: response.status, body: response.headers.get('Content-Type')?.includes('json') ? await response.json() as any : await response.text() };
    };
    const signIn = async (uid: string, name: string) => {
        const { url, attempt } = (await ask(uid, 'signin')).body;
        const address = new URL(url).searchParams;
        expect([address.get('redirect_uri'), address.get('client_id')!.length > 8, address.get('state')!.length >= 32]).toEqual([CODE_PAGE, true, true]);
        const before = calls.length;
        expect((await ask(uid, 'confirm', { attempt, code: ` ${name} ` })).status).toBe(200);
        // Signing in ends with a look at the hours left, which is not what the tests count.
        calls.length = before;
    };
    return { ask, signIn, calls, visited, kept, env };
};

describe('what Kaggle says, read', () => {
    it('takes a state left out of the answer for the queue', () => {
        expect(['QUEUED', undefined, 'RUNNING', 'COMPLETE', 'ERROR', 'CANCEL_ACKNOWLEDGED'].map(stateOf)).toEqual(['queued', 'queued', 'running', 'done', 'failed', 'stopped']);
    });
    it('reads hours however they are written, and counts reserved ones as used', () => {
        expect(['108000s', 5400, '1.06:00:00', '00:30:00', { seconds: '7200' }, 'soon', undefined].map(hoursOf)).toEqual([30, 1.5, 30, 0.5, 2, null, null]);
        expect(quotaOf({ time_used: '3600s', time_reserved: '1800s', total_time_allowed: '108000s' })).toEqual({ used: 1.5, total: 30 });
        expect(quotaOf({})).toBeUndefined();
    });
    it('leaves out the warnings of the tool that turns notebooks into pages, and only those', () => {
        const own = "/kaggle/working/a.py:3: UserWarning: mine\n  x = 1";
        const raw = [
            'SD of the mean: 0.1822\n',
            "/usr/local/lib/python3.13/dist-packages/mistune.py:435: SyntaxWarning: invalid escape sequence '\\|'\n  cells[i][c] = re.sub('x', '|', cell)\n",
            `${own}\n`,
            "/usr/local/lib/python3.13/dist-packages/nbconvert/filters/filter_links.py:36: SyntaxWarning: invalid escape sequence '\\_'\n  text = re.sub(r'_', '_', text)\n",
        ].map(data => ({ data }));
        expect(logText(JSON.stringify(raw))).toBe(`SD of the mean: 0.1822\n${own}`);
    });

    it('turns the log into text, keeping its end', () => {
        expect(logText(JSON.stringify([{ data: '[NbConvertApp] x\n' }, { data: '\u001b[31mмощность' }, { data: ' 0.8\n' }]))).toBe('мощность 0.8');
        expect(logText('plain')).toBe('plain');
        const long = logText(JSON.stringify([{ data: 'x'.repeat(30_000) + 'END' }]));
        expect([long.length < 21_000, long.endsWith('END')]).toEqual([true, true]);
    });
    it('reads datasets as names or addresses', () => {
        expect(datasetsOf('uciml/iris, https://www.kaggle.com/datasets/a-b/c.d?x=1 uciml/iris oops ../../x')).toEqual({ good: ['uciml/iris', 'a-b/c.d'], bad: ['oops', '../../x'] });
    });
    it('sends a notebook without its old results', () => {
        const book = JSON.parse(notebookOf(JSON.stringify({ cells: [{ cell_type: 'code', source: ['a\n', 'b'], outputs: [1], execution_count: 4 }] }))!);
        expect(book.cells[0]).toEqual({ cell_type: 'code', source: 'a\nb', outputs: [], execution_count: null });
        expect([notebookOf('print(1)'), notebookOf('{}')]).toEqual([null, null]);
    });
});

describe('runs on each person\'s own Kaggle account', () => {
    it('signs in, though Kaggle ends its name with a slash, and shows the hours', async () => {
        const w = world({ get_accelerator_quota: () => said({ quota_refresh_time: '2027-01-02T00:00:00Z', gpu_quota: { time_used: '36000s', total_time_allowed: '108000s' } }) });
        expect((await w.ask('u1', 'status')).body).toEqual({ connected: false });
        await w.signIn('u1', 'anna');
        expect((await w.ask('u1', 'status')).body).toEqual({ connected: true, account: 'anna', gpu: { used: 10, total: 30 }, resetsAt: Date.UTC(2027, 0, 2) });
        expect((await w.ask('u2', 'status')).body).toEqual({ connected: false });
        expect([...w.kept.values()].join()).not.toContain('token-anna');
    });

    it('takes a code only for the attempt and the person it was given to', async () => {
        const w = world();
        const { attempt } = (await w.ask('v1', 'signin')).body;
        expect((await w.ask('v2', 'confirm', { attempt, code: 'anna' })).status).toBe(410);
        expect((await w.ask('v1', 'confirm', { attempt, code: 'anna' })).body.again).toBe(true);
        const second = (await w.ask('v1', 'signin')).body.attempt;
        expect((await w.ask('v1', 'confirm', { attempt: second, code: ' ' })).status).toBe(400);
        expect(await w.ask('v1', 'confirm', { attempt: second, code: 'wrong' })).toMatchObject({ status: 502, body: { again: true, error: expect.stringContaining('invalid code') } });
        expect((await w.ask('v1', 'status')).body).toEqual({ connected: false });
    });

    it('starts a private notebook on the asker\'s account, once', async () => {
        const w = world({ save_notebook: r => said({ ref: `/code/${r.slug}`, url: 'x', version_number: 1, invalid_dataset_sources: ['uciml/iris'] }) });
        await w.signIn('u1', 'anna');
        await w.signIn('u2', 'boris');
        const { run } = (await w.ask('u1', 'start', { run: RUN })).body;
        expect(run).toMatchObject({ ref: 'anna/potok-run-abc12345', url: 'https://www.kaggle.com/code/anna/potok-run-abc12345', state: 'queued', title: 'Опыт', missing: ['uciml/iris'] });
        expect(run.code).toBeUndefined();
        expect(w.calls[0].request).toMatchObject({ isPrivate: true, enableInternet: false, machineShape: 'NvidiaTeslaT4', sessionTimeoutSeconds: 1800, text: 'print(1)' });
        expect(w.calls[0].token).toBe('Bearer token-anna');
        await w.ask('u1', 'start', { run: RUN });
        expect(w.calls).toHaveLength(1);
        expect((await w.ask('u2', 'runs')).body.runs).toEqual([]);
        expect((await w.ask('u2', 'check', { id: RUN.id })).status).toBe(404);
        expect((await w.ask('u1', 'runs', { board: 'board2' })).body.runs).toEqual([]);
    });

    it('refuses what cannot be run, before asking Kaggle', async () => {
        const w = world();
        await w.signIn('u1', 'anna');
        for (const wrong of [{ code: ' ' }, { minutes: 721 }, { machine: 'tpu', minutes: 541 }, { datasets: ['../x'] }, { id: '../../etc' }, { minutes: 'x' }]) {
            expect((await w.ask('u1', 'start', { run: { ...RUN, ...wrong } })).status, JSON.stringify(wrong)).toBe(400);
        }
        expect(w.calls).toEqual([]);
    });

    it('says what Kaggle objected to, keeps nothing, and asks to sign in again when that is the reason', async () => {
        const w = world({ save_notebook: () => said({ error: 'Phone verification is required' }) });
        await w.signIn('u1', 'anna');
        await expect(w.ask('u1', 'start', { run: RUN })).rejects.toThrow('Phone verification');
        expect((await w.ask('u1', 'runs')).body.runs).toEqual([]);
        const gone = world({ save_notebook: () => said('Unauthenticated', true) });
        await gone.signIn('u1', 'anna');
        expect(await gone.ask('u1', 'start', { run: RUN })).toMatchObject({ status: 409, body: { signIn: true } });
        expect(await world().ask('u9', 'start', { run: RUN })).toMatchObject({ status: 409, body: { signIn: true } });
    });

    it('gives bots their own runs only, on the account of whoever asked', async () => {
        const w = world({
            save_notebook: r => said({ ref: r.slug }), get_notebook_session_status: () => said({ status: 'COMPLETE' }), get_notebook_info: () => said({}),
            list_notebook_session_output: () => said({ files: [{ url: 'x', file_name: 'a.csv' }], log: 'начало' + '.'.repeat(9000) + 'точность 0.9' }),
            get_accelerator_quota: () => said({ gpu_quota: { time_used: '36000s', total_time_allowed: '108000s' } })
        });
        const tool = (uid: string, name: string, args: object = {}) => kaggleTools(w.env, uid, 'board1').find(t => t.name === name)!.run(args);
        await expect(tool('k1', 'kaggle_run', RUN)).rejects.toThrow('Kaggle не подключён');
        await w.signIn('k1', 'anna');
        await w.ask('k1', 'start', { run: RUN });
        await expect(tool('k1', 'kaggle_result', { id: RUN.id })).rejects.toThrow('не найден');
        const id = (await tool('k1', 'kaggle_run', { title: 'Бот', code: 'print(2)' })).match(/Started: (\w+)/)![1];
        expect(w.calls.at(-1)!.request).toMatchObject({ isPrivate: true, text: 'print(2)', sessionTimeoutSeconds: 3600, enableInternet: false });
        const result = await tool('k1', 'kaggle_result', { id });
        expect(result).toMatch(/Бот.*done.*a\.csv.*точность 0\.9$/s);
        expect(result.length).toBeLessThan(6000);
        const status = await tool('k1', 'kaggle_status');
        expect([status.includes('GPU: 20.0 of 30 h left'), status.includes(id), status.includes(RUN.id)]).toEqual([true, true, false]);
        await w.signIn('k2', 'boris');
        await expect(tool('k2', 'kaggle_result', { id })).rejects.toThrow('не найден');
        expect((await w.ask('k1', 'runs')).body.runs.map((r: any) => r.byBot)).toEqual([true, undefined]);
    });

    it('keeps the whole account out of reach of the common bridge for connected services', async () => {
        const w = world();
        await w.signIn('u1', 'anna');
        const before = w.visited.length;
        const answer = await handleConnectedMcp(new Request(`https://w.test/connect/mcp?server=${encodeURIComponent(KAGGLE)}`, { method: 'POST', body: '{}' }), w.env, 'u1', {});
        expect([answer.status, w.visited.length]).toEqual([401, before]);
    });

    it('follows a run to its log and files, and warns when it came out public', async () => {
        let status: any = { status: 'RUNNING' };
        const address = 'https://www.kaggleusercontent.com/kf/1/signed/out.csv';
        const w = world({
            save_notebook: r => said({ ref: r.slug }),
            get_notebook_session_status: () => said(status),
            get_notebook_info: () => said({ metadata: { is_private: false }, blob: { source: 'print(1)' } }),
            list_notebook_session_output: r => r.pageToken
                ? said({ files: [{ url: address, file_name: 'data/out.csv' }] })
                : said({ files: [{ url: 'https://evil.example/x', file_name: 'x' }], log: JSON.stringify([{ data: 'готово\n' }]), next_page_token: 'p2' })
        });
        await w.signIn('u1', 'anna');
        await w.ask('u1', 'start', { run: RUN });
        const early = (await w.ask('u1', 'check', { id: RUN.id })).body;
        expect([early.run.state, early.run.isPrivate, early.output]).toEqual(['running', false, undefined]);
        status = { status: 'COMPLETE' };
        const late = (await w.ask('u1', 'check', { id: RUN.id })).body;
        expect(late.output).toEqual({ log: 'готово', files: ['x', 'data/out.csv'], more: false });
        expect((await w.ask('u1', 'runs')).body.runs[0].state).toBe('done');
        expect((await w.ask('u1', 'code', { id: RUN.id })).body.code).toBe('print(1)');

        expect(await w.ask('u1', 'file', { id: RUN.id, name: 'data/out.csv' })).toMatchObject({ status: 200, body: 'a,b\n1,2\n' });
        expect(w.visited.find(v => v.url === address)!.token).toBeNull();
        expect((await w.ask('u1', 'file', { id: RUN.id, name: 'x' })).status).toBe(404);
        expect(w.visited.some(v => v.url.includes('evil.example'))).toBe(false);

        await w.ask('u1', 'forget', { id: RUN.id });
        expect((await w.ask('u1', 'runs')).body.runs).toEqual([]);
        await w.ask('u1', 'disconnect');
        expect((await w.ask('u1', 'status')).body).toEqual({ connected: false });
    });
});
