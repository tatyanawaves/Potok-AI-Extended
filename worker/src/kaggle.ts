import { KAGGLE_PEEK, KAGGLE_TRY, MAX_PEEKS, NO_ANSWER, type Trial } from '../../services/kaggleCheck';
import { tell } from './messages';
/**
 * Runs on Kaggle, on each person's own account and weekly hours.
 *
 *   POST /kaggle { action, … }
 *     signin                      Kaggle's sign-in page, and a name for this attempt
 *     confirm { attempt, code }   the code Kaggle showed there
 *     status                      signed in or not, whose account, hours left
 *     runs    { board }           this person's runs started from a board
 *     start   { board, run }      saves a private notebook there and runs it
 *     check   { board, id }       its state; when over, its log and file names
 *     file    { board, id, name } one result file
 *     code    { board, id }       the code that was run
 *     forget  { board, id }       drops it from the list; Kaggle keeps its copy
 *
 * The sign-in is the one of ./oauthConnect, against Kaggle's MCP server, but
 * for its end: Kaggle sends people back only to their own computer or to a
 * page of its own that shows a code, so the code is pasted into our window.
 * That sign-in opens the whole Kaggle account (Kaggle offers nothing
 * narrower), so this file reaches only for the few tools below, and only for
 * notebooks it started itself.
 *
 * Bots reach it through POST /tools/kaggle (kaggleTools): they start runs only
 * after the person's yes (services/runtime/turn) and see only such runs.
 *
 * The list is kept in KV per person and board: colleagues see a result once
 * its owner puts it into a channel, not before.
 */

import { seal, open } from './taskCrypto';
import { accessToken, beginSignIn, completeSignIn, disconnectServer, takePending, secretOf, signedInAs, type OAuthEnv } from './oauthConnect';
import { BOARD_ID, runOffline, userKey } from './sandbox';
import { TRIAL_SECONDS, dataFor, readTrial, trialProgram } from './kaggleTry';
import type { ServerTool } from './mcpServer';
import {
    KAGGLE_RUN, MAX_BOT_CODE, MAX_CODE, MAX_DATASETS, askedRun, MAX_OUTPUT_BYTES, MAX_RUNS, datasetOf, isOver, logText, maxMinutes, quotaOf, stateOf,
    type KaggleRun, type KaggleStatus, type Machine, type RunOutput
} from '../../services/kaggleCore';

export const KAGGLE = 'https://www.kaggle.com/mcp';
/** The only return address Kaggle takes from a site: its own page with a code to copy. */
export const CODE_PAGE = 'https://www.kaggle.com/account/api/oauth/token';
/** Kaggle makes the app's id of its name, and refuses ids as short as "potok". */
const APP_NAME = 'Neon Potok Messenger';
/** Kaggle registers apps only under a local address, though it signs them in with its code page too. Nothing is ever sent here. */
const REGISTERED = 'http://127.0.0.1/oauth/callback';
const KEEP_SECONDS = 180 * 24 * 3600;
const SHAPES: Record<Machine, string | undefined> = { cpu: undefined, gpu: 'NvidiaTeslaT4', tpu: 'TpuV5E8' };

/** The sign-in is missing, expired or withdrawn: the page offers to sign in again. */
class SignInNeeded extends Error {}

type Json = (body: unknown, status: number) => Response;

const listKey = (uid: string, board: string) => `kaggle:${uid}:${board}`;

const readRuns = async (env: OAuthEnv, uid: string, board: string): Promise<KaggleRun[]> => {
    const sealed = await env.CONNECTOR_TOKENS!.get(listKey(uid, board));
    return sealed ? open<KaggleRun[]>(sealed, secretOf(env)) : [];
};

const writeRuns = async (env: OAuthEnv, uid: string, board: string, runs: KaggleRun[]) =>
    env.CONNECTOR_TOKENS!.put(listKey(uid, board), await seal(runs.slice(0, MAX_RUNS), secretOf(env)), { expirationTtl: KEEP_SECONDS });

const tokenOf = async (env: OAuthEnv, uid: string): Promise<string> => {
    const token = await accessToken(env, uid, KAGGLE).catch(error => {
        throw new SignInNeeded(tell().signInNotRenewed(error instanceof Error ? error.message : String(error)));
    });
    if (!token) throw new SignInNeeded(tell().notConnected('Kaggle'));
    return token;
};

/** Kaggle names the account at sign-in; asked again only if that was missed. */
const accountOf = async (env: OAuthEnv, uid: string, token: string): Promise<string | undefined> => {
    const known = await signedInAs(env, uid, KAGGLE);
    if (known) return known;
    const response = await fetch('https://www.kaggle.com/api/v1/oauth2/introspect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token })
    });
    const about: any = await response.json().catch(() => ({}));
    return response.ok && about.active && typeof about.username === 'string' ? about.username || undefined : undefined;
};

/** One tool of Kaggle's server. Its answers are JSON inside a text part. */
const ask = async (token: string, name: string, request: Record<string, unknown>): Promise<any> => {
    const response = await fetch(KAGGLE, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { request } } })
    });
    const raw = await response.text();
    if (response.status === 401) throw new SignInNeeded(tell().notConnected('Kaggle'));
    if (!response.ok) throw new Error(tell().kaggleRefused(response.status));

    let answer: any = null;
    for (const piece of [raw, ...raw.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5))]) {
        try {
            const parsed = JSON.parse(piece);
            if (parsed?.result || parsed?.error) { answer = parsed; break; }
        } catch { /* framing around the answer */ }
    }
    if (!answer) throw new Error(tell().kaggleRefused(response.status));
    if (answer.error) throw new Error(tell().kaggleRefused(answer.error.message || answer.error.code));

    const text = (answer.result.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    if (answer.result.isError) {
        if (/^\s*unauthenticated/i.test(text)) throw new SignInNeeded(tell().notConnected('Kaggle'));
        throw new Error(tell().kaggleRefused(text.slice(0, 500) || '?'));
    }
    try { return JSON.parse(text); } catch { throw new Error(tell().kaggleRefused(text.slice(0, 200) || '?')); }
};

const place = (run: KaggleRun) => {
    const [userName, kernelSlug] = run.ref.split('/');
    return { userName, kernelSlug };
};

/** Result files are served from Kaggle's own host for user content, by a signed address. */
const outputAddress = (raw: unknown): URL | null => {
    try {
        const url = new URL(String(raw));
        return url.protocol === 'https:' && /(^|\.)(kaggleusercontent\.com|kaggle\.com)$/.test(url.hostname) ? url : null;
    } catch { return null; }
};

const status = async (env: OAuthEnv, uid: string): Promise<KaggleStatus> => {
    let token: string;
    try { token = await tokenOf(env, uid); } catch { return { connected: false }; }
    const account = await accountOf(env, uid, token).catch(() => undefined);
    try {
        const quota = await ask(token, 'get_accelerator_quota', {});
        const resetsAt = Date.parse(quota.quota_refresh_time);
        return {
            connected: true, account, gpu: quotaOf(quota.gpu_quota), tpu: quotaOf(quota.tpu_quota),
            ...(Number.isFinite(resetsAt) ? { resetsAt } : {})
        };
    } catch (error) {
        if (error instanceof SignInNeeded) return { connected: false };
        return { connected: true, account, problem: error instanceof Error ? error.message : String(error) };
    }
};

/** What the page sent, or null when it is not something to run. */
const wanted = (raw: any) => {
    const machine: Machine = raw?.machine === 'gpu' || raw?.machine === 'tpu' ? raw.machine : 'cpu';
    const minutes = Math.round(Number(raw?.minutes));
    const datasets = Array.isArray(raw?.datasets) ? raw.datasets.map((d: unknown) => datasetOf(String(d))) : [];
    if (!/^[a-z0-9]{8,16}$/.test(String(raw?.id)) || typeof raw.code !== 'string' || !raw.code.trim() || raw.code.length > MAX_CODE
        || !(minutes >= 1 && minutes <= maxMinutes(machine)) || datasets.length > MAX_DATASETS || datasets.includes(null)) return null;
    return {
        id: String(raw.id), title: String(raw.title || '').trim().slice(0, 120), code: raw.code as string, notebook: raw.notebook === true,
        machine, minutes, internet: raw.internet === true, datasets: datasets as string[]
    };
};

const start = async (env: OAuthEnv, uid: string, board: string, raw: unknown, byBot = false): Promise<KaggleRun | null> => {
    const run = wanted(raw);
    if (!run) return null;
    const runs = await readRuns(env, uid, board);
    const known = runs.find(r => r.id === run.id);
    if (known) return known;

    const token = await tokenOf(env, uid);
    const account = await accountOf(env, uid, token);
    if (!account) throw new SignInNeeded(tell().notConnected('Kaggle'));

    // Kaggle builds the address from the title, in Latin letters only. The
    // person's own title stays with us.
    const name = `potok-run-${run.id}`;
    const saved = await ask(token, 'save_notebook', {
        slug: `${account}/${name}`,
        newTitle: name.replace(/-/g, ' '),
        text: run.code,
        language: 'python',
        kernelType: run.notebook ? 'notebook' : 'script',
        isPrivate: true,
        enableInternet: run.internet,
        enableGpu: run.machine === 'gpu',
        enableTpu: run.machine === 'tpu',
        ...(SHAPES[run.machine] ? { machineShape: SHAPES[run.machine] } : {}),
        datasetDataSources: run.datasets,
        sessionTimeoutSeconds: run.minutes * 60,
        kernelExecutionType: 'SaveAndRunAll'
    });
    if (saved.error) throw new Error(tell().kaggleRefused(saved.error));

    const parts = String(saved.ref || '').split('/').filter(Boolean).slice(-2);
    const ref = parts.length === 2 && parts[0].toLowerCase() === account.toLowerCase() ? parts.join('/') : `${account}/${name}`;
    const { code, ...rest } = run;
    const missing = Array.isArray(saved.invalid_dataset_sources) ? saved.invalid_dataset_sources.map(String) : [];
    const record: KaggleRun = {
        ...rest, title: rest.title || name, ref, url: `https://www.kaggle.com/code/${ref}`,
        startedAt: Date.now(), state: 'queued', ...(byBot ? { byBot } : {}), ...(missing.length ? { missing } : {})
    };
    await writeRuns(env, uid, board, [record, ...runs]);
    return record;
};

/** Follows the list to the file, or to its end. */
const outputs = async (token: string, run: KaggleRun, find?: string) => {
    const files: Array<{ url: string, file_name: string }> = [];
    let log = '', pageToken = '';
    for (let page = 0; page < 5; page++) {
        const part = await ask(token, 'list_notebook_session_output', { ...place(run), pageSize: 100, ...(pageToken ? { pageToken } : {}) });
        files.push(...(part.files || []));
        log ||= part.log || '';
        pageToken = part.next_page_token || '';
        if (!pageToken || (find && files.some(f => f.file_name === find))) break;
    }
    return { files, log, more: Boolean(pageToken) };
};

const check = async (env: OAuthEnv, uid: string, board: string, run: KaggleRun): Promise<{ run: KaggleRun, output?: RunOutput }> => {
    const token = await tokenOf(env, uid);
    const next = { ...run };
    if (!isOver(run.state)) {
        const now = await ask(token, 'get_notebook_session_status', place(run));
        next.state = stateOf(now.status);
        if (now.failure_message) next.failure = String(now.failure_message).slice(0, 1000);
        if (isOver(next.state)) next.seenFinishedAt = Date.now();
    }
    // We asked for a private notebook; make sure that is what came out.
    if (next.isPrivate === undefined) {
        const info = await ask(token, 'get_notebook_info', place(run)).catch(() => null);
        if (typeof info?.metadata?.is_private === 'boolean') next.isPrivate = info.metadata.is_private;
    }
    if (JSON.stringify(next) !== JSON.stringify(run)) {
        const runs = await readRuns(env, uid, board);
        await writeRuns(env, uid, board, runs.map(r => r.id === run.id ? next : r));
    }
    if (!isOver(next.state)) return { run: next };
    const { files, log, more } = await outputs(token, next);
    return { run: next, output: { log: logText(log), files: files.map(f => String(f.file_name)), more } };
};

const file = async (env: OAuthEnv, uid: string, run: KaggleRun, name: string, cors: Record<string, string>, json: Json): Promise<Response> => {
    const found = (await outputs(await tokenOf(env, uid), run, name)).files.find(f => f.file_name === name);
    const url = outputAddress(found?.url);
    if (!url) return json({ error: tell().noFile }, 404);
    // The address is signed by itself: the person's token is not sent along.
    const got = await fetch(url.toString());
    if (!got.ok || !got.body) return json({ error: tell().downloadFailed(got.status) }, 502);
    const tooBig = () => json({ error: tell().fileTooBig(MAX_OUTPUT_BYTES / 1024 / 1024) }, 413);
    if (Number(got.headers.get('Content-Length')) > MAX_OUTPUT_BYTES) return tooBig();

    const reader = got.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_OUTPUT_BYTES) { await reader.cancel(); return tooBig(); }
        parts.push(value);
    }
    // Never a type a browser would open as a page of ours.
    return new Response(new Blob(parts as any[]), {
        status: 200, headers: { ...cors, 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' }
    });
};

/** The end of a log says the most, and a tool's answer is cut at 6000 characters. */
const BOT_LOG = 4500;

const describe = (run: KaggleRun): string =>
    `${run.id} · "${run.title}" · ${run.state} · ${run.machine} · started ${new Date(run.startedAt).toISOString()} · ${run.url}`;

/** Enough of a file for its ends; data beyond this is only begun. */
const PEEK_BYTES = 3_000_000;
const PEEK_TIMEOUT_MS = 12_000;

/** An address on the open internet, not one inside a network; null otherwise. */
export const openAddress = (text: string, base?: string): URL | null => {
    let url: URL;
    try { url = new URL(text, base); } catch { return null; }
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.port && !url.username && !url.password
        && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(host) && !/\.(local|localhost|internal|intranet|lan|home|corp|test|onion|arpa)$/.test(host) ? url : null;
};

/** Files just read for a look, for the trial minutes later: each fetch is one of the few a reply has. */
const KEEP_FILES = 6, KEEP_FILE_MS = 15 * 60_000;
const lately = new Map<string, { text: string, until: number }>();

/** A public text file, or as much of it as is read from here. Web pages and other kinds come with a note. */
const readOpen = (address: string) => readFrom(address).catch(error => {
    // Silence and a lost connection come as errors of many names; what we say ourselves is an Error.
    if (error instanceof SiteSaid || /subrequest/i.test(String(error))) throw error;
    throw new Error(`${NO_ANSWER} (${(error as any)?.name === 'TimeoutError' ? `${PEEK_TIMEOUT_MS / 1000} s` : error instanceof Error ? error.message : String(error)})`);
});
class SiteSaid extends Error { }

const readFrom = async (address: string): Promise<{ text: string, whole: boolean, note?: string }> => {
    const kept = lately.get(address);
    if (kept && kept.until > Date.now()) return { text: kept.text, whole: true };
    let url = openAddress(address);
    const signal = AbortSignal.timeout(PEEK_TIMEOUT_MS);
    for (let hop = 0; hop < 4; hop++) {
        if (!url) throw new SiteSaid('not a public https address');
        const response = await fetch(url.toString(), { redirect: 'manual', signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; data preview)' } });
        if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel();
            url = openAddress(response.headers.get('Location') || '', url.toString());
            continue;
        }
        if (!response.ok || !response.body) { await response.body?.cancel(); throw new SiteSaid(response.status >= 500 ? `${NO_ANSWER} (${response.status})` : `the site answered ${response.status}`); }
        const chunks: Uint8Array[] = [];
        let size = 0, whole = false;
        const reader = response.body.getReader();
        while (size < PEEK_BYTES) {
            const { done, value } = await reader.read();
            if (done) { whole = true; break; }
            chunks.push(value);
            size += value.length;
        }
        if (!whole) await reader.cancel().catch(() => { });
        const text = await new Blob(chunks).text();
        if (text.slice(0, 4000).includes('\0')) return { text, whole: false, note: `Not text (${response.headers.get('Content-Type') || 'unknown type'}).` };
        if (/^\s*<(!doctype html|html)/i.test(text)) return { text, whole: false, note: 'A web page, not a data file.' };
        if (whole) {
            lately.delete(address);
            lately.set(address, { text, until: Date.now() + KEEP_FILE_MS });
            if (lately.size > KEEP_FILES) lately.delete(lately.keys().next().value!);
        }
        return { text, whole };
    }
    throw new SiteSaid('too many redirects');
};

/** How a data file looks: its first and last lines, for code that has to read it. */
export const peek = async (address: string): Promise<string> => {
    const { text, whole, note } = await readOpen(address);
    if (note) return note;
    const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map(line => line.length > 240 ? `${line.slice(0, 239)}…` : line);
    const count = whole ? `${lines.length} lines` : `more than ${lines.length} lines, only the beginning was read`;
    if (lines.length <= 20) return `${count}, all of them:\n${lines.join('\n')}`;
    return `${count}. The first 8:\n${lines.slice(0, 8).join('\n')}${whole ? `\n… The last 10:\n${lines.slice(-10).join('\n')}` : ''}`;
};

/** Runs a script nobody has allowed yet, apart from everything: see ./kaggleTry. */
const tryOut = async (env: OAuthEnv, uid: string, code: string, urls: string[]): Promise<Trial> => {
    const key = await userKey(env, uid, 'e2b');
    if (!key) return { state: 'nokey' };
    const down: string[] = [];
    const data = await dataFor(urls.slice(0, MAX_PEEKS), async url => {
        const { text, whole } = await readOpen(url).catch(error => {
            if (String(error).includes(NO_ANSWER)) down.push(url);
            throw error;
        });
        return whole ? text : null;
    });
    return { ...readTrial(await runOffline(key, trialProgram(code, data), TRIAL_SECONDS)), down };
};

/** What a bot may do on the account of the person it answers. */
export const kaggleTools = (env: OAuthEnv, uid: string, board: string): ServerTool[] => {
    const connected = async <T>(work: () => Promise<T>): Promise<T> => {
        if (!env.CONNECTOR_TOKENS || !secretOf(env)) throw new Error(tell().notEnabled);
        try { return await work(); } catch (error) {
            throw error instanceof SignInNeeded ? new Error(tell().kaggleConnectFirst) : error;
        }
    };
    return [
        {
            name: KAGGLE_RUN,
            description: `Run Python on Kaggle, on the account and free weekly hours of the person you are answering: for heavy work such as training a model or a large simulation, on a CPU, GPU or TPU. They see the whole code and must approve every run. The script runs from start to end with no input. Print what you will need to read later, save files to /kaggle/working; datasets appear under /kaggle/input. It takes minutes to hours, so do not wait for it in this reply: give the person its name and link, and read the result with kaggle_result when asked. Personal, non-commercial use only. Never put secrets or confidential data in the code.`,
            inputSchema: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Short name, in the language of the chat.' },
                    code: { type: 'string', description: `A complete Python script, at most ${MAX_BOT_CODE} characters.` },
                    machine: { type: 'string', enum: ['cpu', 'gpu', 'tpu'], description: 'cpu unless the code really uses a GPU or TPU, whose hours are limited.' },
                    minutes: { type: 'number', description: 'Stop after this many minutes. Default 60, at most 720 (540 on a tpu).' },
                    datasets: { type: 'array', items: { type: 'string' }, description: 'Kaggle datasets as owner/name. Do not invent them.' },
                    internet: { type: 'boolean', description: 'Only if the code must download something, such as a library.' }
                },
                required: ['title', 'code']
            },
            run: a => connected(async () => {
                const run = askedRun(a);
                if (typeof run === 'string') throw new Error(run);
                const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
                const started = await start(env, uid, board, { ...run, id }, true);
                if (!started) throw new Error(tell().kaggleBadRun);
                return `Started: ${describe(started)}${started.missing ? `\nKaggle did not find these datasets: ${started.missing.join(', ')}` : ''}`;
            })
        },
        {
            name: KAGGLE_PEEK,
            description: 'The first and last lines of a data file at a public https address.',
            inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
            run: a => peek(String(a.url || ''))
        },
        {
            name: KAGGLE_TRY,
            description: 'For the service: a trial of a script in a sandbox without internet, before the person is asked.',
            inputSchema: { type: 'object', properties: { code: { type: 'string' }, urls: { type: 'array', items: { type: 'string' } } }, required: ['code'] },
            run: async a => JSON.stringify(typeof a.code === 'string' && a.code.length <= MAX_BOT_CODE
                ? await tryOut(env, uid, a.code, Array.isArray(a.urls) ? a.urls.map(String) : []) : { state: 'unavailable' })
        },
        {
            name: 'kaggle_result',
            description: 'The state of a Kaggle run a bot started, and, once it is over, the end of its log and the names of its files. Your reply is seen by the whole channel.',
            inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The id kaggle_run or kaggle_status gave.' } }, required: ['id'] },
            run: a => connected(async () => {
                const known = (await readRuns(env, uid, board)).find(r => r.byBot && r.id === String(a.id || '').trim());
                if (!known) throw new Error(tell().noKaggleRun);
                const { run, output } = await check(env, uid, board, known);
                const lines = [describe(run)];
                if (run.failure) lines.push(`Failure: ${run.failure}`);
                if (!output) lines.push('Not over yet. Do not ask again in this reply.');
                else {
                    lines.push(`Files (the person can download or send them from the board's Kaggle window): ${output.files.slice(0, 30).join(', ').slice(0, 800) || 'none'}`);
                    lines.push(`Log${output.log.length > BOT_LOG ? ' (its end)' : ''}:\n${output.log.slice(-BOT_LOG) || '(empty)'}`);
                }
                return lines.join('\n');
            })
        },
        {
            name: 'kaggle_status',
            description: 'Hours of GPU and TPU left on Kaggle this week for the person you are answering, and the latest runs bots started for them on this board.',
            inputSchema: { type: 'object', properties: {} },
            run: () => connected(async () => {
                const now = await status(env, uid);
                if (!now.connected) throw new SignInNeeded();
                const left = (['gpu', 'tpu'] as const).map(k => now[k] ? `${k.toUpperCase()}: ${Math.max(0, now[k]!.total - now[k]!.used).toFixed(1)} of ${now[k]!.total} h left` : `${k.toUpperCase()}: unknown`);
                const runs = (await readRuns(env, uid, board)).filter(r => r.byBot).slice(0, 10);
                return `${left.join('; ')}\n${runs.length ? runs.map(describe).join('\n') : 'No runs yet.'}`;
            })
        }
    ];
};

export const handleKaggle = async (request: Request, env: OAuthEnv, uid: string, json: Json, cors: Record<string, string>): Promise<Response> => {
    if (!env.CONNECTOR_TOKENS || !secretOf(env)) return json({ error: tell().notEnabled }, 501);
    const body: any = await request.json().catch(() => ({}));
    if (body.action === 'signin') {
        const { url, state } = await beginSignIn(env, uid, KAGGLE, CODE_PAGE, APP_NAME, REGISTERED);
        return json({ url, attempt: state }, 200);
    }
    if (body.action === 'confirm') {
        const code = String(body.code || '').trim();
        if (!code) return json({ error: tell().kaggleNoCode }, 400);
        const pending = await takePending(env, String(body.attempt || ''));
        if (!pending || pending.uid !== uid || pending.server !== KAGGLE) return json({ error: tell().kaggleLateCode, again: true }, 410);
        try { await completeSignIn(env, pending, code); } catch (error) {
            return json({ error: tell().kaggleRefused(error instanceof Error ? error.message : String(error)), again: true }, 502);
        }
        return json(await status(env, uid), 200);
    }
    if (body.action === 'status') return json(await status(env, uid), 200);
    if (body.action === 'disconnect') { await disconnectServer(env, uid, KAGGLE); return json({ ok: true }, 200); }

    const board = String(body.board || '');
    if (!BOARD_ID.test(board)) return json({ error: 'bad board id' }, 400);
    try {
        if (body.action === 'runs') return json({ runs: await readRuns(env, uid, board) }, 200);
        if (body.action === 'start') {
            const run = await start(env, uid, board, body.run);
            return run ? json({ run }, 200) : json({ error: tell().kaggleBadRun }, 400);
        }
        const runs = await readRuns(env, uid, board);
        const run = runs.find(r => r.id === body.id);
        if (!run) return json({ error: tell().noKaggleRun }, 404);
        if (body.action === 'forget') {
            await writeRuns(env, uid, board, runs.filter(r => r !== run));
            return json({ ok: true }, 200);
        }
        if (body.action === 'check') return json(await check(env, uid, board, run), 200);
        if (body.action === 'file') return await file(env, uid, run, String(body.name || ''), cors, json);
        if (body.action === 'code') {
            const info = await ask(await tokenOf(env, uid), 'get_notebook_info', place(run));
            return json({ code: String(info?.blob?.source ?? '') }, 200);
        }
        return json({ error: 'unknown action' }, 400);
    } catch (error) {
        if (error instanceof SignInNeeded) return json({ error: error.message, signIn: true }, 409);
        throw error;
    }
};
