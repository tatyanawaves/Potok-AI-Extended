import { dailyLimitOf } from './spendLimit';
import type { User } from 'firebase/auth';
import { readMcpTokens } from './mcpCredentials';
import { collection, onSnapshot, orderBy, limit, query } from 'firebase/firestore';
import { auth, db } from './firebase';
import { AISettings } from '../types';
import { say, uiLanguage } from './uiMessages';

/**
 * Server tasks: an orchestrated meeting run by the worker (worker/src/
 * agentTasks.ts) instead of this tab. It keeps going when the tab closes, and
 * every member of the board sees its progress live.
 *
 * To act for the user, the worker needs their model key and a way to stay
 * signed in as them for longer than an hour — their Firebase refresh token.
 * Both are sent once, over HTTPS, and stored only sealed, for the life of the
 * task. The person is told this before starting one.
 */

const TASKS_URL: string = (import.meta.env.VITE_TASKS_WORKER_URL || import.meta.env.VITE_PIPEDREAM_WORKER_URL || '')
    .replace(/\/$/, '');

export const serverTasksAvailable = (): boolean => Boolean(TASKS_URL);

export interface ServerTask {
    id: string;
    status: 'unconfirmed' | 'queued' | 'running' | 'done' | 'stopped' | 'failed';
    phase: 'planning' | 'working' | 'checking' | 'waiting' | 'finishing' | 'done';
    /** While paused on a slow job: when it wakes up. */
    waitUntil?: number;
    task: string;
    channelId: string;
    startedBy: string;
    startedByName: string;
    bots: string[];
    bot?: string;
    progress: number;
    step: number;
    totalSteps: number;
    result?: string;
    error?: string;
    cancelRequested?: boolean;
    createdAt: number;
    updatedAt: number;
}

export const isActive = (task: ServerTask) => task.status === 'queued' || task.status === 'running';

/** A task that has said nothing for this long is probably gone. */
export const STALE_AFTER_MS = 20 * 60_000;

export const subscribeToTasks = (boardId: string, callback: (tasks: ServerTask[], cached?: boolean) => void,
    failed: (revoked: boolean) => void = () => callback([])) =>
    onSnapshot(
        query(collection(db, 'boards', boardId, 'tasks'), orderBy('createdAt', 'desc'), limit(10)),
        { includeMetadataChanges: true },
        snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }) as ServerTask), snap.metadata.fromCache),
        error => failed(error.code === 'permission-denied' || error.code === 'unauthenticated')
    );

const post = async (path: string, body: unknown, user = auth.currentUser): Promise<any> => {
    if (!user) throw new Error('Not signed in');

    const token = await user.getIdToken();
    if (auth.currentUser !== user) throw new Error(say().server.accountChanged);
    const response = await fetch(`${TASKS_URL}${path}`, {
        method: 'POST',
        headers: { 'Accept-Language': uiLanguage(), 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || say().server.answered(response.status));
    return data;
};

export interface StartTaskOptions {
    brief: string;
    boardId: string;
    channelId: string;
    channelName: string;
    task: string;
    maxSteps: number;
    botIds: string[];
    toolPolicy: 'off' | 'auto';
    settings: AISettings;
}

const launches = new Map<string, Promise<string>>();

export const startServerTask = (options: StartTaskOptions): Promise<string> => {
    const user = auth.currentUser;
    if (!user) return Promise.reject(new Error('Not signed in'));
    const { settings } = options;
    if (!settings.openRouterKey || settings.openRouterKey === 'google-auth') {
        return Promise.reject(new Error(say(settings.language).server.taskNeedsKey));
    }
    const intent = JSON.stringify([user.uid, options.boardId, options.channelId, options.task,
        [...options.botIds].sort(), options.maxSteps, options.toolPolicy, settings.apiBaseUrl,
        settings.openRouterModel, settings.memoryModel, settings.embeddingModel]);
    const pending = launches.get(intent);
    if (pending) return pending;
    const sent = submitLaunch(options, intent, user).finally(() => launches.delete(intent));
    launches.set(intent, sent);
    return sent;
};

async function submitLaunch(options: StartTaskOptions, intent: string, user: User): Promise<string> {
    const { settings } = options;
    // Only a digest and an operation id survive reload. Fetch fresh credentials on retry.
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(intent));
    const key = 'potok.task.start.' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    const operationId = sessionStorage.getItem(key) || crypto.randomUUID();
    sessionStorage.setItem(key, operationId);

    const { taskId } = await post('/tasks/start', {
        operationId, brief: options.brief, authorType: settings.userType,
        boardId: options.boardId,
        channelId: options.channelId,
        channelName: options.channelName,
        task: options.task,
        maxSteps: options.maxSteps,
        botIds: options.botIds,
        toolPolicy: options.toolPolicy,
        authorName: settings.agentName || 'User',
        settings: {
            apiBaseUrl: settings.apiBaseUrl || undefined,
            openRouterModel: settings.openRouterModel || undefined,
            memoryModel: settings.memoryModel || undefined,
            embeddingModel: settings.embeddingModel || undefined,
            fallbackModel: settings.fallbackModel || undefined,
            dailyRequestLimit: dailyLimitOf(settings),
            language: settings.language
        },
        apiKey: settings.openRouterKey,
        refreshToken: user.refreshToken,
        mcpTokens: readMcpTokens(user.uid)
    }, user);
    if (typeof taskId !== 'string' || !taskId) throw new Error(say(settings.language).server.notStarted);
    if (sessionStorage.getItem(key) === operationId) sessionStorage.removeItem(key);
    return taskId;
}

export const cancelServerTask = (boardId: string, taskId: string): Promise<void> =>
    post('/tasks/cancel', { boardId, taskId });

/** Tool servers on this machine are out of the worker's reach. */
export const isLocalUrl = (url: string): boolean => {
    try {
        const host = new URL(url).hostname;
        return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local');
    } catch {
        return false;
    }
};
