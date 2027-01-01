import { describe, it, expect } from 'vitest';
import { approvalVia } from '../worker/src/runtimeParts';

/** A Firestore stand-in where the person answers after a couple of polls. */
const fakeRest = (answer: 'allowed' | 'denied' | null) => {
    const docs = new Map<string, any>();
    let polls = 0;
    return {
        docs,
        rest: {
            create: async (collection: string, data: any, id: string) => { docs.set(`${collection}/${id}`, { ...data }); return id; },
            get: async (path: string) => {
                const data = docs.get(path);
                if (!data) return null;
                if (answer && ++polls >= 2) data.status = answer;
                return { id: path, data, updateTime: '' };
            },
            delete: async (path: string) => { docs.delete(path); }
        } as any
    };
};

describe('tool requests from the server', () => {
    it('waits for the person\'s yes, then cleans up', async () => {
        const { rest, docs } = fakeRest('allowed');
        const ask = approvalVia(rest, 'b', 'bob', async () => { });
        expect(await ask('Helper', 'send_email', { to: 'x' }, 'foreign')).toBe(true);
        expect(docs.size).toBe(0);
    });

    it('passes on what the check of the code found', async () => {
        const { rest } = fakeRest('allowed');
        let kept: any;
        const create = rest.create;
        rest.create = async (c: string, d: any, id: string) => { kept = d; return create(c, d, id); };
        await approvalVia(rest, 'b', 'bob', async () => { })('H', 'kaggle_run', {}, undefined, { problems: ['x'], reviewed: true });
        expect(JSON.parse(kept.check)).toEqual({ problems: ['x'], reviewed: true });
    });

    it('passes long code whole, waits longer for it, and leaves requests for the reply', async () => {
        const pauses: number[] = [];
        let args = '', left = 40;
        const { rest } = fakeRest(null);
        const create = rest.create, get = rest.get;
        rest.create = async (c: string, d: any, id: string) => { args = d.args; return create(c, d, id); };
        rest.get = async (p: string) => { left--; return get(p); };
        const code = 'x = 1\n'.repeat(4000);
        expect(await approvalVia(rest, 'b', 'bob', async ms => { pauses.push(ms); }, { left: () => left })('H', 'kaggle_run', { code })).toBe('unanswered');
        expect(JSON.parse(args).code).toBe(code);
        expect(pauses.length).toBeLessThan(22);
        expect(left).toBeGreaterThanOrEqual(13);
        expect(Math.round(pauses.reduce((a, b) => a + b))).toBe(240000);
    });

    it('gives the whole time even with few requests to spare, and no look past them', async () => {
        for (const start of [14, 18, 24]) {
            let left = start;
            const pauses: number[] = [];
            const { rest } = fakeRest(null);
            const get = rest.get;
            rest.get = async (p: string) => { left--; return get(p); };
            expect(await approvalVia(rest, 'b', 'bob', async ms => { pauses.push(ms); }, { left: () => left })('H', 'kaggle_run', {})).toBe('unanswered');
            expect([left >= 13, Math.round(pauses.reduce((a, b) => a + b))], String(start)).toEqual([true, 240000]);
        }
    });

    it('takes a no as a no', async () => {
        const { rest } = fakeRest('denied');
        expect(await approvalVia(rest, 'b', 'bob', async () => { })('Helper', 'send_email', {})).toBe(false);
    });

    it('records who is asked, about what, and why', async () => {
        const { rest, docs } = fakeRest('allowed');
        let seen: any;
        const original = rest.create;
        rest.create = async (c: string, d: any, id: string) => { seen = d; return original(c, d, id); };
        await approvalVia(rest, 'b', 'bob', async () => { })('Helper', 'sandbox_shell', { command: 'ls' }, 'foreign');
        expect(seen).toMatchObject({ requestedBy: 'bob', bot: 'Helper', tool: 'sandbox_shell', reason: 'foreign', status: 'pending' });
        expect(JSON.parse(seen.args)).toEqual({ command: 'ls' });
        expect(docs.size).toBe(0);
    });
});
