/**
 * Erasing old messages of boards whose owner has set a term
 * (services/retentionCore).
 *
 *   POST /retention  { boardId, days, refreshToken }   days: null forgets the board
 *
 * What to erase is said by the board itself, board.retention, read anew before
 * every run: once the owner removes it, nothing more is erased. Here, in KV
 * under retain:{boardId}, is only the owner's sealed sign-in, with which the
 * erasing passes the same security rules as when they do it by hand.
 *
 * A run is short, to fit the requests a tick may make; what is left is done by
 * the next ones, and only then is the board's next date moved on.
 */

import { RETENTION_PAUSE, DAY, RETENTION_DAYS, TASK_OVER, cleanRetention, filesOf } from '../../services/retentionCore';
import { FirestoreRest, TokenSource, toValue } from './firestoreRest';
import { decodePayload, firestoreConfig, fixedToken, sealingSecret, type TaskEnv } from './agentTasks';
import type { ScheduleKv } from './schedules';
import { BOARD_ID } from './sandbox';
import { open, seal } from './taskCrypto';

export interface RetentionEnv extends TaskEnv {
    CONNECTOR_TOKENS?: ScheduleKv | any;
    FILES?: { delete(key: string | string[]): Promise<void> } | any;
}

interface RetentionRecord {
    uid: string;
    boardId: string;
    /** { refreshToken }, sealed. */
    sealed: string;
    /** As on the board, so that it is not read before its time. */
    nextAt: number;
    /** Channels up to this id are done in the erasure under way; ALL_CHANNELS: all. */
    after?: string;
}

type Json = (body: unknown, status: number) => Response;
const keyOf = (boardId: string) => `retain:${boardId}`;
const ALL_CHANNELS = '\uffff';
const PAGE = 50;
/** Requests to Firestore in one run: the free plan allows a tick 50, shared with schedules. */
const REQUESTS = 14;

const enabled = (env: RetentionEnv) => Boolean(env.CONNECTOR_TOKENS && env.FILES && env.FIREBASE_WEB_API_KEY && sealingSecret(env));

export const handleRetention = async (request: Request, env: RetentionEnv, uid: string, idToken: string, json: Json): Promise<Response> => {
    if (!enabled(env)) return json({ error: 'Erasing by term is not enabled on this worker' }, 501);
    const body: any = await request.json().catch(() => ({}));
    const boardId = typeof body.boardId === 'string' ? body.boardId : '';
    if (!BOARD_ID.test(boardId)) return json({ error: 'boardId is required' }, 400);
    const kv = env.CONNECTOR_TOKENS as ScheduleKv;

    if (body.days === null) {
        const raw = await kv.get(keyOf(boardId));
        if (raw && (JSON.parse(raw) as RetentionRecord).uid === uid) await kv.delete(keyOf(boardId));
        return json({ ok: true }, 200);
    }
    if (!RETENTION_DAYS.includes(body.days)) return json({ error: 'Unknown term' }, 400);
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.slice(0, 4000) : '';
    if (!refreshToken) return json({ error: 'refreshToken is required' }, 400);

    const asCaller = new FirestoreRest(firestoreConfig(env), fixedToken(idToken));
    const board = await asCaller.get(`boards/${boardId}`).catch(() => null);
    if (!board || board.data.ownerId !== uid) return json({ error: 'Only the board owner can set a term' }, 403);
    const claims = decodePayload(await new TokenSource(firestoreConfig(env), refreshToken).get());
    if (claims.user_id !== uid && claims.sub !== uid) return json({ error: 'The refresh token belongs to another account' }, 403);

    const retention = { days: body.days, nextAt: Date.now() + RETENTION_PAUSE };
    // The sign-in first: a board never says it erases when nothing would.
    await kv.put(keyOf(boardId), JSON.stringify({
        uid, boardId, nextAt: retention.nextAt, sealed: await seal({ refreshToken }, sealingSecret(env))
    } satisfies RetentionRecord));
    await asCaller.update(`boards/${boardId}`, { retention }, 'currentDocument.exists=true');
    return json({ retention }, 200);
};

/** Works on at most one board that is due. Returns how many documents it erased. */
export const runRetention = async (env: RetentionEnv, at: number): Promise<number> => {
    if (!enabled(env)) return 0;
    const kv = env.CONNECTOR_TOKENS as ScheduleKv;
    let cursor: string | undefined;
    do {
        const page = await kv.list({ prefix: 'retain:', cursor });
        cursor = page.list_complete ? undefined : page.cursor;
        for (const { name } of page.keys) {
            const raw = await kv.get(name);
            const record = raw ? JSON.parse(raw) as RetentionRecord : null;
            if (!record || record.nextAt > at) continue;
            try {
                const erased = await runBoard(env, kv, name, record, at);
                if (erased !== null) return erased;
            } catch (error) {
                console.error('[retention]', name, error);
                // The sign-in is over or the board is gone: no later try can do
                // better. The board shows its owner that the date has passed.
                if (/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|INVALID_GRANT|PERMISSION_DENIED|permission/i.test(String((error as Error)?.message))) {
                    await kv.delete(name);
                }
            }
        }
    } while (cursor);
    return 0;
};

/** null: there was nothing to do on this board, another may have the turn. */
const runBoard = async (env: RetentionEnv, kv: ScheduleKv, key: string, record: RetentionRecord, at: number): Promise<number | null> => {
    const { refreshToken } = await open<{ refreshToken: string }>(record.sealed, sealingSecret(env));
    const rest = new FirestoreRest(firestoreConfig(env), new TokenSource(firestoreConfig(env), refreshToken));
    const path = `boards/${record.boardId}`;
    const board = await rest.get(path);
    const retention = board && cleanRetention(board.data.retention);
    if (!board || !retention || board.data.deleting || board.data.ownerId !== record.uid) {
        await kv.delete(key);
        return null;
    }
    if (retention.nextAt > at) {
        await kv.put(key, JSON.stringify({ ...record, nextAt: retention.nextAt, after: undefined }));
        return null;
    }

    const cutoff = at - retention.days * DAY;
    let left = REQUESTS, erased = 0, after = record.after ?? '';
    const older = (parent: string, collectionId: string, field: string, limit = PAGE) => {
        left--;
        return rest.query(parent, {
            from: [{ collectionId }],
            where: { fieldFilter: { field: { fieldPath: field }, op: 'LESS_THAN', value: toValue(cutoff) } },
            orderBy: [{ field: { fieldPath: field }, direction: 'ASCENDING' }],
            limit
        });
    };
    const erase = async (paths: string[]) => {
        if (!paths.length) return;
        left--;
        await rest.deleteAll(paths);
        erased += paths.length;
    };
    /** Empties one query; false when the run is out of requests. */
    const clear = async (parent: string, collectionId: string, field: string, before?: (rows: { id: string, data: any }[]) => Promise<string[]>): Promise<boolean> => {
        while (left >= 2) {
            const rows = await older(parent, collectionId, field);
            const extra = rows.length && before ? await before(rows) : [];
            await erase([...rows.map(r => `${parent}/${collectionId}/${r.id}`), ...extra]);
            if (rows.length < PAGE) return true;
        }
        return false;
    };

    let done = true;
    if (after !== ALL_CHANNELS) {
        left--;
        const channels = (await rest.query(path, { from: [{ collectionId: 'channels' }] })).map(c => c.id).sort().filter(id => id > after);
        for (const id of channels) {
            const channel = `${path}/channels/${id}`;
            done = await clear(channel, 'messages', 'timestamp', async rows => {
                // Files first: a message that is gone can no longer name them.
                const keys = rows.flatMap(r => filesOf(r.data, record.boardId, id).map(f => f.key));
                for (let i = 0; i < keys.length; i += 500) await env.FILES.delete(keys.slice(i, i + 500));
                // The summary retells these messages, so it goes in the same write.
                return [`${channel}/memory/summary`];
            });
            if (!done) break;
            after = id;
        }
        if (done) after = ALL_CHANNELS;
    }
    if (done) done = await clear(path, 'notes', 'createdAt');
    if (done && left >= 3) {
        // A task still at work is left alone: it would write itself back.
        const tasks = await older(path, 'tasks', 'createdAt', 300);
        await erase(tasks.filter(t => TASK_OVER.includes(t.data.status)).map(t => `${path}/tasks/${t.id}`));
        const nextAt = at + RETENTION_PAUSE;
        // Only the date: a term removed meanwhile must not come back.
        await rest.updateNested(path, 'retention', { nextAt });
        await kv.put(key, JSON.stringify({ ...record, nextAt, after: undefined }));
    } else if (after !== (record.after ?? '')) {
        await kv.put(key, JSON.stringify({ ...record, after }));
    }
    return erased;
};
