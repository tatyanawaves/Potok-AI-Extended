import { tell } from './messages';
/**
 * Server tasks: an orchestrated meeting that runs in this worker instead of a
 * browser tab, so it goes on when the tab closes and survives restarts.
 *
 *   POST /tasks/start   { boardId, channelId, channelName, task, maxSteps,
 *                         botIds, toolPolicy, settings, apiKey, refreshToken }
 *   POST /tasks/cancel  { boardId, taskId }
 *
 * The run is a Cloudflare Workflow (./agentWorkflow): every wave of steps is a
 * durable step, so a restart resumes where it stopped instead of starting over.
 * Progress is written to boards/{boardId}/tasks/{taskId}, which the board
 * shows live to every member.
 *
 * The task acts as the person who started it — their model key, their
 * Firestore permissions — and nothing else. Their secrets travel sealed.
 */

import type { AISettings, BoardMember } from '../../types';
import { isBot, parseMentions } from '../../services/mentions';
import { McpClient, sameHttpOrigin } from '../../services/mcp';
import { MAX_ORCHESTRATED_STEPS } from '../../services/orchestratorCore';
import { isGone } from '../../services/taskWatch';
import type { TaskContext } from '../../services/runtime/orchestrate';
import { FirestoreRest, TokenSource, restAgentStore, hasPro, type FirestoreConfig } from './firestoreRest';
import { fileReaders, usageHooksFor } from './runtimeParts';
import { signerFor, verifierFor, type BotKeyEnv } from './botKey';
import { seal, open } from './taskCrypto';

/** The Workflow binding, typed structurally so tests need no Cloudflare globals. */
export interface TaskWorkflowBinding {
    get(id: string): Promise<{ status(): Promise<{ status: string }>; terminate?(): Promise<void> }>;
    create(options: {
        id?: string;
        params?: TaskParams;
        retention?: { successRetention?: string; errorRetention?: string };
    }): Promise<{ id: string }>;
}

export interface TaskEnv extends BotKeyEnv {
    FIREBASE_PROJECT_ID: string;
    FIREBASE_WEB_API_KEY?: string;
    /** Key material for sealing task secrets; falls back to the Pipedream secret. */
    TASK_SEALING_SECRET?: string;
    PIPEDREAM_CLIENT_SECRET?: string;
    /** Local development against the Firebase emulators only. */
    AUTH_EMULATOR_HOST?: string;
    FIRESTORE_EMULATOR_HOST?: string;
    AGENT_TASKS?: TaskWorkflowBinding;
}

export interface TaskParams {
    brief?: { content: string; authorType: 'human' | 'agent' };
    taskId: string;
    boardId: string;
    channelId: string;
    channelName: string;
    task: string;
    maxSteps: number;
    toolPolicy: 'off' | 'auto';
    bots: BoardMember[];
    author: { id: string, name: string };
    /** Non-secret model settings. */
    settings: Pick<AISettings, 'apiBaseUrl' | 'openRouterModel' | 'memoryModel' | 'embeddingModel' | 'fallbackModel' | 'dailyRequestLimit' | 'language'>;
    /** { apiKey, refreshToken, mcpTokens }, sealed. */
    sealed: string;
    /** This worker's public origin, to reach its own Pipedream bridge in-process. */
    selfOrigin: string;
}

interface Secrets {
    apiKey: string;
    refreshToken: string;
    mcpTokens?: Record<string, string>;
}

export const taskPath = (boardId: string, taskId: string) => `boards/${boardId}/tasks/${taskId}`;

export const sealingSecret = (env: TaskEnv) => env.TASK_SEALING_SECRET || env.PIPEDREAM_CLIENT_SECRET || '';

export const firestoreConfig = (env: TaskEnv): FirestoreConfig => {
    if (!env.FIREBASE_WEB_API_KEY) throw new Error('Server tasks are not configured: FIREBASE_WEB_API_KEY');
    return {
        projectId: env.FIREBASE_PROJECT_ID,
        apiKey: env.FIREBASE_WEB_API_KEY,
        firestoreEmulatorHost: env.FIRESTORE_EMULATOR_HOST || undefined,
        authEmulatorHost: env.AUTH_EMULATOR_HOST || undefined
    };
};

/** A token source that is just the caller's current ID token. */
export const fixedToken = (idToken: string) => ({ get: async () => idToken });

export const decodePayload = (jwt: string): any => {
    try {
        const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(part + '='.repeat((4 - part.length % 4) % 4)));
    } catch {
        return {};
    }
};

export interface OpenRuntime {
    ctx: TaskContext;
    rest: FirestoreRest;
    cancelRequested(): Promise<boolean>;
    deleting(): Promise<boolean>;
    setTask(fields: Record<string, unknown>): Promise<void>;
}

/**
 * Opens a task's secrets and builds the runtime it runs with. `selfFetch`
 * serves requests to this worker's own address in-process.
 */
export const openRuntime = async (
    env: TaskEnv,
    params: TaskParams,
    selfFetch: (request: Request) => Promise<Response>
): Promise<OpenRuntime> => {
    const secrets = await open<Secrets>(params.sealed, sealingSecret(env));
    const tokens = new TokenSource(firestoreConfig(env), secrets.refreshToken);
    const rest = new FirestoreRest(firestoreConfig(env), tokens);

    // The Pipedream bridge takes the user's ID token and is reached in-process
    // (a Worker cannot fetch its own address); other servers take the token
    // the user saved for them.
    const mcp = new McpClient(
        async url => sameHttpOrigin(url, params.selfOrigin) ? tokens.get() : secrets.mcpTokens?.[url],
        (url, init) => sameHttpOrigin(url, params.selfOrigin) ? selfFetch(new Request(url, init)) : fetch(url, init)
    );

    const store = restAgentStore(rest, {
        mcp,
        // Tasks of different people run side by side in one isolate.
        scope: params.author.id,
        ...fileReaders(params.selfOrigin, selfFetch, () => tokens.get()),
        // Bot replies the server writes are signed, and bots believe only signed ones.
        sign: await signerFor(env),
        isAuthentic: await verifierFor(env)
    });

    const usageHooks = usageHooksFor(rest, params.author.id, params.settings);

    const settings: AISettings = {
        ...params.settings,
        usageHooks,
        wholeAnswers: true,
        openRouterKey: secrets.apiKey,
        openRouterModel: params.settings.openRouterModel || '',
        aiProvider: 'openrouter',
        language: 'ru',
        userType: 'agent',
        following: []
    };

    const path = taskPath(params.boardId, params.taskId);
    return {
        rest,
        ctx: {
            store, settings,
            boardId: params.boardId,
            channelId: params.channelId,
            channelName: params.channelName,
            bots: params.bots,
            task: params.task,
            maxSteps: params.maxSteps,
            author: params.author,
            toolPolicy: params.toolPolicy
        },
        deleting: async () => {
            const board = await rest.get(`boards/${params.boardId}`);
            if (!board || board.data.deleting) return true;
            const channel = await rest.get(`boards/${params.boardId}/channels/${params.channelId}`);
            return !channel || Boolean(channel.data.deleting);
        },
        cancelRequested: async () => Boolean((await rest.get(path))?.data.cancelRequested),
        setTask: async fields => {
            if (!await rest.update(path, { ...fields, updatedAt: Date.now() }, 'currentDocument.exists=true')) {
                throw new Error('Task no longer exists');
            }
        }
    };
};

async function digest(value: unknown): Promise<string> {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function postTaskBrief(rest: FirestoreRest, params: TaskParams) {
    if (!params.brief) return;
    const channel = `boards/${params.boardId}/channels/${params.channelId}`;
    const id = `brief-${params.taskId}`;
    const stamp = { lastMessageAt: Date.now(), lastMessageAuthorId: params.author.id };
    try {
        await rest.create(`${channel}/messages`, {
            boardId: params.boardId, channelId: params.channelId, authorId: params.author.id, postedBy: params.author.id,
            authorName: params.author.name, authorType: params.brief.authorType,
            content: params.brief.content, mentions: parseMentions(params.brief.content), timestamp: stamp.lastMessageAt
        }, id);
    } catch (error) {
        if (!await rest.get(`${channel}/messages/${id}`)) throw error;
        return;
    }
    await Promise.allSettled([channel, `boards/${params.boardId}`].map(path =>
        rest.update(path, stamp, 'currentDocument.exists=true')));
}

type Json = (body: unknown, status: number) => Response;

export const handleTaskStart = async (
    request: Request, env: TaskEnv, uid: string, idToken: string, json: Json
): Promise<Response> => {
    if (!env.AGENT_TASKS) return json({ error: tell().notEnabled }, 501);
    if (!sealingSecret(env)) return json({ error: 'Server tasks are not configured: no sealing secret' }, 501);

    const body: any = await request.json().catch(() => ({}));
    const { boardId, channelId, channelName, task, botIds, apiKey, refreshToken } = body;
    if (![boardId, channelId, task, apiKey, refreshToken].every(v => typeof v === 'string' && v.trim())) {
        return json({ error: 'boardId, channelId, task, apiKey and refreshToken are required' }, 400);
    }

    // The refresh token must be the caller's own: exchange it once and compare.
    const tokens = new TokenSource(firestoreConfig(env), refreshToken);
    const fresh = await tokens.get();
    if (decodePayload(fresh).user_id !== uid && decodePayload(fresh).sub !== uid) {
        return json({ error: tell().otherAccount }, 403);
    }

    // Read as the caller: the board's rules answer "is this person a member".
    const asCaller = new FirestoreRest(firestoreConfig(env), fixedToken(idToken));
    if (!await hasPro(asCaller, uid)) {
        return json({ error: tell().proRequired }, 403);
    }
    const board = await asCaller.get(`boards/${boardId}`).catch(() => null);
    if (!board) return json({ error: tell().noBoard }, 403);

    const members: BoardMember[] = board.data.members || [];
    const bots = members.filter(m => isBot(m) && (!Array.isArray(botIds) || botIds.includes(m.id)));

    const operation = body.operationId ?? crypto.randomUUID(); // Older clients submit once without a key.
    if (typeof operation !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(operation)) {
        return json({ error: 'Invalid operation id' }, 400);
    }
    const taskId = await digest([uid, boardId, operation]);
    const maxSteps = Math.min(Math.max(Number(body.maxSteps) || 4, 1), MAX_ORCHESTRATED_STEPS);
    const toolPolicy = body.toolPolicy === 'off' ? 'off' : 'auto';
    const authorName = String(body.authorName || 'User').slice(0, 60);
    const text = String(task).slice(0, 2000);
    const intent = await digest([channelId, text, maxSteps, toolPolicy, Array.isArray(botIds) ? [...botIds].sort() : null,
        body.settings?.apiBaseUrl, body.settings?.openRouterModel, body.settings?.memoryModel, body.settings?.embeddingModel]);
    const path = taskPath(boardId, taskId);
    let record = await asCaller.get(path);
    if (!record) {
        if (!bots.length) return json({ error: tell().noBots }, 400);
        const now = Date.now();
        try {
            await asCaller.create(`boards/${boardId}/tasks`, {
                status: 'unconfirmed', phase: 'planning', intent, task: text, channelId,
                startedBy: uid, startedByName: authorName, bots: bots.map(b => b.name),
                progress: 0, step: 0, totalSteps: maxSteps, createdAt: now, updatedAt: now
            }, taskId);
        } catch (error) {
            // Another request may have reserved it, or we may have lost the reply.
            record = await asCaller.get(path);
            if (!record) throw error;
        }
        record ??= await asCaller.get(path);
    }
    if (!record) return json({ error: tell().taskUnavailable }, 503);
    if (record.data.startedBy !== uid || record.data.intent !== intent) {
        return json({ error: 'Operation id already belongs to another request' }, 409);
    }
    if (record.data.status !== 'unconfirmed') return json({ taskId }, 200);
    if (board.data.deleting || record.data.cancelRequested) return json({ error: tell().beingRemoved }, 409);

    if (!bots.length) return json({ error: tell().noBots }, 400);
    const params: TaskParams = {
        taskId, boardId, channelId,
        ...(typeof body.brief === 'string' ? { brief: {
            content: body.brief.slice(0, 4000), authorType: body.authorType === 'agent' ? 'agent' as const : 'human' as const
        } } : {}),
        channelName: String(channelName || 'general'),
        task: String(task).slice(0, 2000),
        maxSteps, toolPolicy, bots,
        author: { id: uid, name: authorName },
        settings: {
            apiBaseUrl: body.settings?.apiBaseUrl || undefined,
            openRouterModel: body.settings?.openRouterModel || undefined,
            memoryModel: body.settings?.memoryModel || undefined,
            embeddingModel: body.settings?.embeddingModel || undefined,
            fallbackModel: typeof body.settings?.fallbackModel === 'string' ? body.settings.fallbackModel.slice(0, 200) || undefined : undefined,
            dailyRequestLimit: Number.isFinite(Number(body.settings?.dailyRequestLimit)) ? Math.max(0, Math.floor(Number(body.settings.dailyRequestLimit))) : undefined,
            language: (['ru', 'en', 'kk'] as const).find(l => l === body.settings?.language) || 'ru'
        },
        sealed: await seal({ apiKey, refreshToken, mcpTokens: body.mcpTokens || {} } satisfies Secrets, sealingSecret(env)),
        selfOrigin: new URL(request.url).origin
    };

    // Kept briefly: the instance stores its parameters, sealed secrets included.
    try {
        await env.AGENT_TASKS.create({
            id: taskId, params, retention: { successRetention: '1 day', errorRetention: '3 days' }
        });
    } catch {
        // Duplicate creation and a lost response can both mean the workflow exists.
        const instance = await env.AGENT_TASKS.get(taskId).then(handle => handle.status()).catch(() => null);
        if (!instance || instance.status === 'unknown') {
            return json({ error: tell().startUnconfirmed }, 503);
        }
        if (['errored', 'terminated', 'complete'].includes(instance.status)) {
            const status = instance.status === 'complete' ? 'done' : instance.status === 'terminated' ? 'stopped' : 'failed';
            await asCaller.update(path, { status, phase: 'done', updatedAt: Date.now() }, `currentDocument.updateTime=${record.updateTime}`);
            return json({ taskId }, 200);
        }
    }
    // A fast workflow may already have written running or done. Never rewind it.
    await asCaller.update(path, { status: 'queued', updatedAt: Date.now() }, `currentDocument.updateTime=${record.updateTime}`);

    return json({ taskId }, 200);
};

/**
 * Asks a task to stop. It finishes the wave in progress, then posts its
 * report marked as stopped — cutting a bot off mid-answer would lose the work
 * already paid for. One whose run is gone cannot answer, so it is marked as
 * stopped here.
 */
export const handleTaskCancel = async (
    request: Request, env: TaskEnv, _uid: string, idToken: string, json: Json
): Promise<Response> => {
    const body: any = await request.json().catch(() => ({}));
    if (typeof body.boardId !== 'string' || typeof body.taskId !== 'string') {
        return json({ error: 'boardId and taskId are required' }, 400);
    }
    const asCaller = new FirestoreRest(firestoreConfig(env), fixedToken(idToken));
    const path = taskPath(body.boardId, body.taskId);
    const record = await asCaller.get(path);
    if (record && ['queued', 'running'].includes(record.data.status) && isGone(record.data)) {
        // Only the person who started it may write this; for anyone else it stays a request.
        const closed = await asCaller.update(path, { status: 'stopped', phase: 'done', cancelRequested: true, updatedAt: Date.now() },
            `currentDocument.updateTime=${record.updateTime}`).catch(() => false);
        if (closed) {
            // In case it is only stuck: it must not come back to life. Mostly there is nothing left to end.
            await env.AGENT_TASKS?.get(body.taskId).then(run => run.terminate?.()).catch(() => undefined);
            return json({ ok: true }, 200);
        }
    }
    await asCaller.update(path, { cancelRequested: true });
    return json({ ok: true }, 200);
};
