import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataFor, readTrial, trialProgram } from '../worker/src/kaggleTry';
import { kaggleTools } from '../worker/src/kaggle';
import { seal } from '../worker/src/taskCrypto';

/** The program is Python: run for real where there is one. */
const python = ['python3', 'python'].find(name => spawnSync(name, ['-c', 'print(1)']).stdout?.toString().trim() === '1');
const DATA = { 'https://data.example.org/t.csv': 'Год,Янв\n1979,.12\n' };

const attempt = (code: string, seconds = 20) => {
    const out = mkdtempSync(join(tmpdir(), 'trial-'));
    try {
        const { stdout, stderr } = spawnSync(python!, ['-c', 'import sys; exec(sys.stdin.read())'], { input: trialProgram(code, DATA, seconds, out.replace(/\\/g, '/')), encoding: 'utf8' });
        expect(stderr).toBe('');
        return readTrial(stdout);
    } finally { rmSync(out, { recursive: true, force: true }); }
};

describe.skipIf(!python)('a trial of a script', () => {
    it('hands over the data people named and reaches the end', () => {
        const code = `import urllib.request
with urllib.request.urlopen(urllib.request.Request("https://data.example.org/t.csv", headers={"User-Agent": "x"}), timeout=5) as r:
    text = r.read().decode("utf-8")
assert text.startswith("Год") and text.splitlines()[1] == "1979,.12", text`;
        expect(attempt(code)).toEqual({ state: 'passed', error: '', files: [] });
    });
    it('shows where the script stopped', () => {
        const trial = attempt('def f(c):\n    return c[3]\nf([1, 2, 3])');
        expect(trial.state).toBe('failed');
        expect(trial.error).toMatch(/script\.py", line 3.*line 2.*IndexError/s);
        expect(trial.error).not.toContain('runpy');
        expect(attempt('raise SystemExit("мало месяцев")')).toMatchObject({ state: 'failed', error: 'мало месяцев' });
    });
    it('blames no code for what it cannot be given here', () => {
        expect(attempt('import urllib.request\ntry:\n    urllib.request.urlopen("https://other.example/x")\nexcept Exception: pass').state).toBe('unavailable');
        expect(attempt('import socket\nsocket.create_connection(("evil.example", 443))').state).toBe('unavailable');
        expect(attempt('import no_such_library_here').state).toBe('unavailable');
    });
    it('stops waiting, and cannot be told by the script how it went', () => {
        expect(attempt('import time\ntime.sleep(30)', 1).state).toBe('unfinished');
        expect(attempt('print("@@TRIAL@@" + \'{"state":"passed"}\')\n1/0').state).toBe('failed');
    });
});

describe('the sandbox of a trial', () => {
    afterEach(() => vi.unstubAllGlobals());
    const world = async (execute: () => Response) => {
        const kept = new Map<string, string>(), calls: any[] = [];
        const env: any = { TASK_SEALING_SECRET: 'secret-for-tests', CONNECTOR_TOKENS: { get: async (k: string) => kept.get(k) ?? null, put: async (k: string, v: string) => { kept.set(k, v); }, delete: async (k: string) => { kept.delete(k); } } };
        kept.set('key:anna:e2b', await seal('e2b_key', env.TASK_SEALING_SECRET));
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
            calls.push([init.method || 'GET', url, init.body ? JSON.parse(init.body) : undefined]);
            if (url === 'https://api.e2b.app/sandboxes') return Response.json({ sandboxID: 'box1', envdAccessToken: 't' });
            if (url.includes('/execute')) return execute();
            return url.startsWith('https://data.') ? new Response('a,b\n1,2\n') : new Response(null, { status: 204 });
        }));
        const run = async (uid: string, name: string, args: object) => kaggleTools(env, uid, 'board1').find(t => t.name === name)!.run(args as any);
        return { calls, run };
    };
    it('has no internet, is used once, and is deleted whatever happens', async () => {
        const report = JSON.stringify({ type: 'stdout', text: '@@TRIAL@@{"state":"passed","files":["a.png"]}\n' });
        const { calls, run } = await world(() => new Response(report));
        await run('anna', 'kaggle_peek', { url: 'https://data.example.org/once.csv' });
        expect(JSON.parse(await run('anna', 'kaggle_try', { code: 'print(1)', urls: ['https://data.example.org/once.csv'] }))).toEqual({ state: 'passed', files: ['a.png'], down: [] });
        expect(calls.find(c => c[1].endsWith('/sandboxes'))[2].allow_internet_access).toBe(false);
        // The look a moment ago already fetched the file.
        expect(calls.map(c => c[0])).toEqual(['GET', 'POST', 'POST', 'DELETE']);
        const broken = await world(() => new Response('{}', { status: 500 }));
        await expect(broken.run('anna', 'kaggle_try', { code: 'print(1)' })).rejects.toThrow();
        expect(broken.calls.at(-1)[0]).toBe('DELETE');
    });
    it('names the data whose site is silent, and not the one that refuses', async () => {
        const report = JSON.stringify({ type: 'stdout', text: '@@TRIAL@@{"state":"unavailable","error":"trial: no access to https://data.example.org/down.csv"}\n' });
        const { run } = await world(() => new Response(report));
        const sandbox = globalThis.fetch;
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
            if (url.endsWith('/down.csv')) return new Response('', { status: 522 });
            if (url.endsWith('/lost.csv')) throw new TypeError('connection lost');
            if (url.endsWith('/shut.csv')) return new Response('', { status: 403 });
            return sandbox(url, init);
        }));
        const at = (name: string) => `https://data.example.org/${name}.csv`;
        expect(JSON.parse(await run('anna', 'kaggle_try', { code: 'print(1)', urls: [at('down'), at('lost'), at('shut')] })).down.sort()).toEqual([at('down'), at('lost')]);
        await expect(run('anna', 'kaggle_peek', { url: at('down') })).rejects.toThrow('the site did not answer (522)');
        await expect(run('anna', 'kaggle_peek', { url: at('shut') })).rejects.toThrow('the site answered 403');
    });
    it('says when there is no key, and asks nobody for anything', async () => {
        const { calls, run } = await world(() => new Response(''));
        expect([await run('boris', 'kaggle_try', { code: 'print(1)' }), calls]).toEqual(['{"state":"nokey"}', []]);
    });
    it('leaves out files that are missing or too big', async () => {
        const big = 'x'.repeat(4_000_001);
        expect(await dataFor(['a', 'b', 'c', 'd'], async u => { if (u === 'c') throw new Error('x'); return u === 'a' ? 'ok' : u === 'b' ? big : null; })).toEqual({ a: 'ok' });
        expect(readTrial('no such report')).toEqual({ state: 'unavailable', error: 'no report: no such report' });
    });
});
