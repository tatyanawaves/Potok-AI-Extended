import type { CodeCheck } from '../../services/kaggleCheck';
import { tell } from './messages';
/**
 * Pieces shared by everything that runs bots on this worker — server tasks
 * (./agentTasks) and replies to mentions (./botReplies).
 */

import type { FirestoreRest } from './firestoreRest';
import { dailyLimitOf, overLimit, limitMessage, addToDay, type UsageHooks } from '../../services/spendLimit';
import { dayKey } from '../../services/usage';
import { alwaysAsked } from '../../services/toolPermissions';

/** Board files through this worker's own /files with the user's token, so membership is checked as for the app. */
export const fileReaders = (
    selfOrigin: string,
    selfFetch: (request: Request) => Promise<Response>,
    token: () => Promise<string>
) => {
    const readOwnFile = async (key: string): Promise<Response> => {
        const url = new URL('/files', selfOrigin);
        url.searchParams.set('key', key);
        const response = await selfFetch(new Request(url, { headers: { Authorization: `Bearer ${await token()}` } }));
        if (!response.ok) throw new Error(tell().downloadFailed(response.status));
        return response;
    };
    return {
        readAttachment: async (key: string) => (await readOwnFile(key)).text(),
        readAttachmentDataUrl: async (key: string, contentType: string) => {
            const bytes = new Uint8Array(await (await readOwnFile(key)).arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return `data:${contentType};base64,${btoa(binary)}`;
        }
    };
};

/**
 * The person's daily ceiling, counted in the same tally as in the browser.
 * Per run, not module-wide: runs of different people share this process.
 */
export const usageHooksFor = (rest: FirestoreRest, uid: string, settings: { dailyRequestLimit?: number }): UsageHooks => {
    const spendPath = `users/${uid}/private/spend`;
    const limit = dailyLimitOf(settings);
    return {
        gate: async () => {
            if (limit <= 0) return;
            const doc = await rest.get(spendPath).catch(() => null);
            const used = Number(doc?.data?.days?.[dayKey()]?.requests || 0);
            if (overLimit(used, limit)) throw new Error(limitMessage(limit));
        },
        record: async (tokens, cost) => {
            const doc = await rest.get(spendPath).catch(() => null);
            const days = addToDay(doc?.data?.days, dayKey(), tokens, 1, cost || 0);
            if (doc) await rest.update(spendPath, { days });
            else await rest.create(`users/${uid}/private`, { days }, 'spend');
        }
    };
};

/**
 * The same tally for one reply, in two requests instead of three per model
 * call: today's count is read once, kept here, and written once by flush().
 * A reply's model calls run one after another, so nothing is lost between them.
 */
export const batchedUsageHooksFor = (rest: FirestoreRest, uid: string, settings: { dailyRequestLimit?: number }): UsageHooks & { flush(): Promise<void> } => {
    const spendPath = `users/${uid}/private/spend`;
    const limit = dailyLimitOf(settings);
    let loaded: Promise<{ exists: boolean, days: any }> | null = null;
    const load = () => (loaded ??= rest.get(spendPath)
        .then(doc => ({ exists: Boolean(doc), days: doc?.data?.days }))
        .catch(() => ({ exists: false, days: undefined })));
    let pending = { tokens: 0, requests: 0, cost: 0 };
    return {
        gate: async () => {
            if (limit <= 0) return;
            const { days } = await load();
            const used = Number(days?.[dayKey()]?.requests || 0) + pending.requests;
            if (overLimit(used, limit)) throw new Error(limitMessage(limit));
        },
        record: async (tokens, cost) => {
            pending = { tokens: pending.tokens + tokens, requests: pending.requests + 1, cost: pending.cost + (cost || 0) };
        },
        flush: async () => {
            if (!pending.requests) return;
            // Read again just before writing: another reply may have counted meanwhile.
            const doc = await rest.get(spendPath).catch(() => null);
            const days = addToDay(doc?.data?.days, dayKey(), pending.tokens, pending.requests, pending.cost);
            pending = { tokens: 0, requests: 0, cost: 0 };
            if (doc) await rest.update(spendPath, { days });
            else await rest.create(`users/${uid}/private`, { days }, 'spend');
        }
    };
};

/** How long a person has to answer a tool request. */
export const APPROVAL_TIMEOUT_MS = 120_000;
/** A run on Kaggle comes with code to read first. */
export const LONG_APPROVAL_MS = 240_000;
/**
 * Quick at first, then rarer: every look is an outgoing request, and one a
 * second and a half for two minutes used up all a reply has (./budget).
 */
const FIRST_POLL_MS = 1_500, LONGEST_POLL_MS = 20_000;
/** What asking must leave for the rest of the reply. */
const APPROVAL_RESERVE = 14;
/** Past this the request could not be shown whole, and nobody says yes to what they cannot see. */
const MAX_ARGS = 200_000;

/**
 * Asks the person who called the bot, from the server: a request document
 * their open tab shows as the usual dialog and answers. No answer in time
 * starts nothing, but is not passed on as a refusal. Rules: only that person reads it and only they set its status.
 */
export const approvalVia = (rest: FirestoreRest, boardId: string, uid: string, sleep = (ms: number) => new Promise(r => setTimeout(r, ms)), budget?: { left(): number }) =>
    async (bot: string, tool: string, args: Record<string, any>, reason?: 'foreign', check?: CodeCheck): Promise<boolean | 'unanswered'> => {
        const shown = JSON.stringify(args);
        if (shown.length > MAX_ARGS) return false;
        const id = crypto.randomUUID();
        const path = `boards/${boardId}/approvals/${id}`;
        await rest.create(`boards/${boardId}/approvals`, {
            requestedBy: uid, bot, tool,
            args: shown,
            ...(reason ? { reason } : {}),
            ...(check ? { check: JSON.stringify(check) } : {}),
            status: 'pending',
            createdAt: Date.now()
        }, id);
        const time = alwaysAsked(tool) ? LONG_APPROVAL_MS : APPROVAL_TIMEOUT_MS;
        const began = Date.now();
        let pause = FIRST_POLL_MS, slept = 0;
        try {
            for (;;) {
                const left = time - Math.max(slept, Date.now() - began);
                const looks = budget ? budget.left() - APPROVAL_RESERVE : Infinity;
                if (left <= 0 || looks < 0) break;
                // With few requests to spare the looks are spread out: the person gets the whole time anyway.
                const wait = Math.min(left, Math.max(pause, left / (looks + 1)));
                await sleep(wait);
                slept += wait;
                pause = Math.min(LONGEST_POLL_MS, pause * 1.35);
                const doc = await rest.get(path).catch(() => null);
                if (doc?.data.status === 'allowed') return true;
                if (doc?.data.status === 'denied') return false;
            }
            return 'unanswered';
        } finally {
            await rest.delete(path).catch(() => { });
        }
    };

/** How often a reply being written is saved for the channel to show. */
const DRAFT_EVERY_MS = 2500;
/**
 * Draft saves per reply at most. Each is an outgoing request, and a server
 * run has a budget of them (./budget); the reply itself matters more.
 */
const MAX_DRAFT_WRITES = 8;
/** While requests are kept for a trial of code: enough to show that the bot is at work. */
const HELD_DRAFT_WRITES = 2;

/**
 * The reply as the model writes it, kept in a draft document the channel
 * shows until the finished message arrives. Throttled; `done` removes it.
 */
export const draftWriter = (rest: FirestoreRest, boardId: string, channelId: string, uid: string, budget?: { left(): number, hold?: number }) => {
    const pending = new Map<string, { name: string, text: string }>();
    let writes = 0;
    const written = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let chain = Promise.resolve();

    const flush = () => {
        timer = null;
        const batch = [...pending.entries()];
        pending.clear();
        chain = chain.then(async () => {
            for (const [botId, { name, text }] of batch) {
                // Out of saves or close to the budget's reserve: the finished reply will show instead.
                if (writes >= (budget?.hold ? HELD_DRAFT_WRITES : MAX_DRAFT_WRITES) || (budget && budget.left() < 15 + (budget.hold ?? 0))) continue;
                writes++;
                const path = `boards/${boardId}/channels/${channelId}/drafts/${botId}`;
                const data = { botName: name, text: text.slice(-8000), postedBy: uid, updatedAt: Date.now() };
                try {
                    if (written.has(botId)) await rest.update(path, data);
                    else { await rest.create(`boards/${boardId}/channels/${channelId}/drafts`, data, botId).catch(() => rest.update(path, data)); written.add(botId); }
                } catch { /* a draft is a courtesy; the reply itself still lands */ }
            }
        });
    };

    // Once the reply is posted, a late delta must not bring the draft back:
    // it would sit under the reply for good.
    let closed = false;

    return {
        write: (botId: string, name: string, text: string) => {
            if (closed) return;
            pending.set(botId, { name, text });
            timer ??= setTimeout(flush, DRAFT_EVERY_MS);
        },
        /** Saves what waits for its turn: a timer must not outlive the step that set it. */
        settle: async () => {
            if (timer) { clearTimeout(timer); flush(); }
            await chain;
        },
        done: async () => {
            closed = true;
            if (timer) { clearTimeout(timer); timer = null; }
            pending.clear();
            await chain;
            await Promise.all([...written].map(botId =>
                rest.delete(`boards/${boardId}/channels/${channelId}/drafts/${botId}`).catch(() => { })));
            written.clear();
        }
    };
};
