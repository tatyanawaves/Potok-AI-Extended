import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { openRuntime, type TaskParams } from '../worker/src/agentTasks';
import { seal } from '../worker/src/taskCrypto';
import { TokenSource } from '../worker/src/firestoreRest';
import { sameHttpOrigin } from '../services/mcp';

it('keeps two worker runs separate across initialization, discovery and invocation', async () => {
    const handshakes: string[] = [];
    function respond(method: string, identity: string, session: string | null): Response {
        if (method === 'initialize') {
            handshakes.push(identity);
            return Response.json({ result: {} }, { headers: { 'mcp-session-id': identity } });
        }
        if (session !== identity) return new Response('wrong session', { status: 403 });
        if (method === 'notifications/initialized') return new Response(null, { status: 202 });
        const result = method === 'tools/list' ? { tools: [{ name: identity }] } : { content: [{ type: 'text', text: identity }] };
        return Response.json({ result });
    }
    const server = createServer(async (req, res) => {
        const parts = [];
        for await (const part of req) parts.push(part);
        const { method } = JSON.parse(Buffer.concat(parts).toString());
        const answer = respond(method, req.headers.authorization || '', String(req.headers['mcp-session-id'] || ''));
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        res.end(await answer.text());
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const external = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/mcp';
    const origin = 'https://test-worker.invalid';
    const internal = origin + '/tools/mock';
    const secret = 'local-fixture';
    const refresh = vi.spyOn(TokenSource.prototype, 'get').mockResolvedValue('fixture-id-token');
    try {
        const clients = await Promise.all(['one', 'two'].map(async id => {
            const params = { selfOrigin: origin, taskId: id, boardId: 'board', channelId: 'channel',
                settings: {}, author: { id, name: id }, sealed: await seal({
                    apiKey: 'fixture', refreshToken: 'fixture', mcpTokens: { [external]: id }
                }, secret) } as TaskParams;
            const run = await openRuntime({ FIREBASE_PROJECT_ID: 'demo-potok', FIREBASE_WEB_API_KEY: 'fixture',
                TASK_SEALING_SECRET: secret }, params, async request => {
                expect(request.url).toBe(internal);
                expect(request.headers.get('authorization')).toBe('Bearer fixture-id-token');
                return respond((await request.json()).method, id, request.headers.get('mcp-session-id'));
            });
            return run.ctx.store.mcp;
        }));
        await Promise.all(clients.map(async (client, i) => {
            const id = ['one', 'two'][i];
            for (const [url, identity] of [[internal, id], [external, 'Bearer ' + id]]) {
                const [a, b] = await Promise.all([client.connect(url), client.connect(url)]);
                expect(a).toBe(b);
                expect(a.tools.map(tool => tool.name)).toEqual([identity]);
                expect(await client.call(a, identity, {})).toBe(identity);
            }
        }));
        expect(handshakes.sort()).toEqual(['Bearer one', 'Bearer two', 'one', 'two']);
    } finally {
        refresh.mockRestore();
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});

it('compares the full HTTP origin including scheme and port', () => {
    expect(sameHttpOrigin('https://EXAMPLE.test:443/tool', 'https://example.test')).toBe(true);
    for (const url of ['http://example.test', 'https://example.test:444', 'https://other.test', 'invalid']) {
        expect(sameHttpOrigin(url, 'https://example.test')).toBe(false);
    }
});
