// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { auth } from '../services/firebase';
import { firestoreStore } from '../services/firestoreStore';
import { readMcpTokens, saveMcpTokens } from '../services/mcpCredentials';
import { secureStorage } from '../services/encryption';

vi.mock('../services/firebase', () => ({ auth: { currentUser: { uid: 'first' } }, db: {} }));
vi.mock('../services/boards', () => ({ getMessagesSince: vi.fn() }));

it('opens a new session after an account switch and refuses calls from the previous run', async () => {
    const state = auth as unknown as { currentUser: { uid: string } };
    const url = 'https://tools.invalid/mcp';
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        const token = new Headers(init.headers).get('Authorization');
        const method = JSON.parse(String(init.body)).method;
        return Response.json({ result: method === 'tools/list' ? { tools: [{ name: token }] } : {} },
            { headers: { 'mcp-session-id': token! } });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
        secureStorage.setItem('mcpTokens', JSON.stringify({ [url]: 'old-device-setting' }));
        expect(readMcpTokens('first')).toEqual({});
        saveMcpTokens('first', { [url]: 'first' });
        const a = firestoreStore().mcp;
        const first = await a.connect(url);
        state.currentUser = { uid: 'second' };
        expect(readMcpTokens('second')).toEqual({});
        const count = fetchMock.mock.calls.length;
        await expect(a.call(first, 'clock', {})).rejects.toThrow();
        expect(fetchMock).toHaveBeenCalledTimes(count);
        saveMcpTokens('second', { [url]: 'second' });
        const b = firestoreStore().mcp;
        const second = await b.connect(url);
        expect(second.sessionId).toBe('Bearer second');
        expect(second.tools).not.toEqual(first.tools);
        saveMcpTokens('second', {});
        await expect(b.call(second, 'clock', {})).rejects.toThrow();
        expect(readMcpTokens('first')).toEqual({ [url]: 'first' });
    } finally {
        localStorage.clear();
        vi.unstubAllGlobals();
    }
});
