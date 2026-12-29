import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleTaskCancel, handleTaskStart, postTaskBrief, type TaskEnv, type TaskParams } from '../worker/src/agentTasks';
import { FirestoreRest, TokenSource } from '../worker/src/firestoreRest';

afterEach(() => vi.restoreAllMocks());

function fixture() {
    const docs = new Map<string, { id: string; data: Record<string, any>; updateTime: string }>();
    const workflows = new Map<string, TaskParams>();
    let revision = 0;
    function write(path: string, data: Record<string, unknown>) {
        docs.set(path, { id: path.split('/').pop()!, data, updateTime: String(++revision) });
    }
    write('entitlements/user', { proUntilMs: Date.now() + 60_000 });
    write('boards/b', { members: [{ id: 'bot', name: 'Bot', type: 'bot' }] });
    vi.spyOn(TokenSource.prototype, 'get').mockResolvedValue('x.' + btoa('{"sub":"user"}') + '.x');
    vi.spyOn(FirestoreRest.prototype, 'get').mockImplementation(async path => docs.get(path) || null);
    vi.spyOn(FirestoreRest.prototype, 'create').mockImplementation(async (collection, data, id) => {
        const path = collection + '/' + id;
        if (docs.has(path)) throw Error('already exists');
        write(path, data);
        return id!;
    });
    vi.spyOn(FirestoreRest.prototype, 'update').mockImplementation(async (path, patch, condition) => {
        const old = docs.get(path);
        if (!old || (condition?.startsWith('currentDocument.updateTime=') &&
            condition !== 'currentDocument.updateTime=' + old.updateTime)) return false;
        write(path, { ...old.data, ...patch });
        return true;
    });
    const create = vi.fn(async ({ id, params }: { id?: string; params?: TaskParams }) => {
        if (workflows.has(id!)) throw Error('instance already exists');
        workflows.set(id!, params!);
        return { id: id! };
    });
    const env: TaskEnv = {
        FIREBASE_PROJECT_ID: 'demo-potok', FIREBASE_WEB_API_KEY: 'fixture', TASK_SEALING_SECRET: 'fixture',
        AGENT_TASKS: { create, get: async id => ({ status: async () => ({ status: workflows.has(id) ? 'running' : 'unknown' }) }) }
    };
    const start = (changes = {}) => handleTaskStart(new Request('http://localhost/tasks/start', {
        method: 'POST', body: JSON.stringify({ boardId: 'b', channelId: 'c', task: 'hello',
            apiKey: 'test', refreshToken: 'test', operationId: 'operation', brief: 'hello @Bot', ...changes })
    }), env, 'user', 'fixture', (body, status) => Response.json(body, { status }));
    return { docs, workflows, create, start, write };
}

describe('server task launch', () => {
    it('recovers the reservation after a refused launch and deduplicates concurrent retries', async () => {
        const { create, docs, workflows, start } = fixture();
        create.mockRejectedValueOnce(Error('unavailable'));
        expect((await start()).status).toBe(503);
        const [path] = [...docs.keys()].filter(key => key.includes('/tasks/'));
        expect(docs.get(path)?.data.status).toBe('unconfirmed');
        const results = await Promise.all([start(), start()]);
        expect(results.map(r => r.status)).toEqual([200, 200]);
        const ids = await Promise.all(results.map(r => r.json()));
        expect(ids[0]).toEqual(ids[1]);
        expect(workflows.size).toBe(1);
        expect(docs.get(path)?.data.status).toBe('queued');
        expect((await start({ task: 'different' })).status).toBe(409);
    });

    it('recognizes a created instance when its acknowledgement is lost', async () => {
        const { create, workflows, start, docs } = fixture();
        create.mockImplementationOnce(async ({ id, params }) => {
            workflows.set(id!, params!);
            throw Error('connection closed');
        });
        const response = await start();
        expect(response.status).toBe(200);
        const { taskId } = await response.json();
        const saved = docs.get('boards/b/tasks/' + taskId)!;
        saved.data.status = 'done';
        // The Firestore record outlives workflow retention.
        workflows.clear();
        expect(await (await start()).json()).toEqual({ taskId });
        expect(create).toHaveBeenCalledTimes(1);
        expect(saved.data.status).toBe('done');
    });

    it('keeps fast workflow progress and writes the initial message once on replay', async () => {
        const { start, create, workflows, write, docs } = fixture();
        create.mockImplementationOnce(async ({ id, params }) => {
            workflows.set(id!, params!);
            const path = 'boards/b/tasks/' + id;
            write(path, { ...docs.get(path)!.data, status: 'running' });
            return { id: id! };
        });
        const { taskId } = await (await start()).json();
        expect(docs.get('boards/b/tasks/' + taskId)?.data.status).toBe('running');
        const rest = new FirestoreRest({ projectId: 'demo-potok' }, { get: async () => 'fixture' });
        await postTaskBrief(rest, workflows.get(taskId)!);
        await postTaskBrief(rest, workflows.get(taskId)!);
        const messages = [...docs.entries()].filter(([path]) => path.includes('/messages/'));
        expect(messages).toHaveLength(1);
        expect(messages[0][1].data.mentions).toEqual(['Bot']);
    });
});

describe('stopping a server task', () => {
    const setUp = (task: Record<string, unknown>) => {
        const { docs, write } = fixture();
        write('boards/b/tasks/t', { status: 'running', startedBy: 'user', ...task });
        const terminate = vi.fn(async () => undefined);
        const env = { FIREBASE_PROJECT_ID: 'demo-potok', FIREBASE_WEB_API_KEY: 'fixture',
            AGENT_TASKS: { create: vi.fn(), get: async () => ({ status: async () => ({ status: 'running' }), terminate }) } } as unknown as TaskEnv;
        const stop = () => handleTaskCancel(new Request('http://localhost/tasks/cancel', { method: 'POST', body: JSON.stringify({ boardId: 'b', taskId: 't' }) }),
            env, 'user', 'fixture', (body, status) => Response.json(body, { status }));
        return { stop, terminate, saved: () => docs.get('boards/b/tasks/t')!.data };
    };

    it('asks a live one, which stops by itself after its wave', async () => {
        const { stop, terminate, saved } = setUp({ updatedAt: Date.now() });
        expect((await stop()).status).toBe(200);
        expect(saved()).toMatchObject({ status: 'running', cancelRequested: true });
        expect(terminate).not.toHaveBeenCalled();
    });

    it('closes one that went silent, even if a stop was asked for before', async () => {
        const { stop, terminate, saved } = setUp({ updatedAt: Date.now() - 3_600_000, cancelRequested: true });
        expect((await stop()).status).toBe(200);
        expect(saved()).toMatchObject({ status: 'stopped', phase: 'done' });
        expect(terminate).toHaveBeenCalledOnce();
    });

    it('leaves a finished one as it is', async () => {
        const { stop, saved } = setUp({ status: 'done', updatedAt: 1 });
        await stop();
        expect(saved().status).toBe('done');
    });
});
