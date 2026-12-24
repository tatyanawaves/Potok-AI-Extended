import { afterEach, expect, it, vi } from 'vitest';
import { startServerTask, type StartTaskOptions } from '../services/serverTasks';

vi.mock('../services/mcpCredentials', () => ({ readMcpTokens: () => ({}) }));
vi.mock('../services/firebase', () => ({ db: {}, auth: { currentUser: {
    uid: 'user', refreshToken: 'test-refresh', getIdToken: async () => 'fixture'
} } }));

afterEach(() => vi.unstubAllGlobals());

it('reuses an unacknowledged launch, merges double submits and allows an intentional new run', async () => {
    const values = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => values.set(k, v),
        removeItem: (k: string) => values.delete(k)
    });
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const id = JSON.parse(String(init.body)).operationId;
        requests.push(id);
        if (requests.length === 1) throw Error('response lost');
        return Response.json({ taskId: 'acknowledged' });
    });
    const options = {
        boardId: 'b', channelId: 'c', channelName: 'test', botIds: ['bot'], task: 'test-draft',
        brief: 'test-draft @Bot', settings: { openRouterKey: 'test-key' }, maxSteps: 2, toolPolicy: 'off'
    } as StartTaskOptions;
    const first = startServerTask(options);
    expect(startServerTask(options)).toBe(first);
    await expect(first).rejects.toThrow('response lost');
    expect(JSON.stringify([...values])).not.toMatch(/test-draft|test-key|test-refresh/);
    // Reload the module to drop any in-memory state but retain tab storage.
    vi.resetModules();
    const { startServerTask: retry } = await import('../services/serverTasks');
    await expect(retry(options)).resolves.toBe('acknowledged');
    expect(requests[0]).toBe(requests[1]);
    expect(values.size).toBe(0);
    await retry(options);
    expect(requests[2]).not.toBe(requests[1]);
});
