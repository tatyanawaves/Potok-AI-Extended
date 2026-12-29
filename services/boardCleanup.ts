import {
    collection, deleteDoc, doc, getCountFromServer, getDocsFromServer, limit, query, startAfter,
    updateDoc, where, writeBatch
} from 'firebase/firestore';
import type { DocumentReference, Firestore, Query, QueryDocumentSnapshot } from 'firebase/firestore';
import type { MessageAttachment } from '../types';
import { filesOf } from './retentionCore.ts';
import { isGone } from './taskWatch.ts';
import { say } from './uiMessages.ts';

const PAGE_SIZE = 40;

/**
 * Which of these hold anything. Most parts of a board are empty, and counting
 * them all at once takes one round trip instead of one for each. Only counting
 * may run in parallel: many server reads at a time, mixed with deletions, make
 * the SDK report the database as unavailable.
 */
const filled = async (sources: Query[]): Promise<Query[]> => {
    const counts = await Promise.all(sources.map(source => getCountFromServer(source)));
    return sources.filter((_, i) => counts[i].data().count > 0);
};

/** Always read the server: an empty offline cache cannot confirm a purge. */
export async function drain(source: Query, beforeDelete?: (row: QueryDocumentSnapshot) => Promise<void>) {
    for (;;) {
        const page = await getDocsFromServer(query(source, limit(PAGE_SIZE)));
        if (page.empty) return;
        const batch = writeBatch(source.firestore);
        for (const row of page.docs) {
            await beforeDelete?.(row);
            batch.delete(row.ref);
        }
        await batch.commit();
    }
}

/** Deletes messages, each after its own files are gone. */
export const clearMessages = (
    messages: Query, boardId: string, channelId: string,
    removeFiles: (files: MessageAttachment[]) => Promise<void>
) => drain(messages, async message => {
    await removeFiles(filesOf(message.data(), boardId, channelId));
});

async function stopTasks(tasks: Query) {
    // Scan the entire scope before deleting anything, including tasks older
    // than the UI window. Re-reading with a cursor needs no composite index.
    const deadline = Date.now() + 30_000;
    for (;;) {
        let active = false;
        let cursor: QueryDocumentSnapshot | undefined;
        for (;;) {
            const page = await getDocsFromServer(query(tasks, ...(cursor ? [startAfter(cursor)] : []), limit(PAGE_SIZE)));
            if (page.empty) break;
            const batch = writeBatch(tasks.firestore);
            let requested = false;
            for (const row of page.docs) {
                const task = row.data();
                if (task.status !== 'running' && task.status !== 'queued') continue;
                // One whose server died will never report that it stopped: waiting for it made the board impossible to delete.
                if (!isGone(task)) active = true;
                if (!task.cancelRequested) {
                    batch.update(row.ref, { cancelRequested: true });
                    requested = true;
                }
            }
            if (requested) await batch.commit();
            if (page.size < PAGE_SIZE) break;
            cursor = page.docs[page.size - 1];
        }
        if (!active) return;
        if (Date.now() >= deadline) throw new Error(say().boards.tasksStopping);
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}

/** A labelling's parts are removed by name: unfinished labels cannot even be listed. The set goes last, so a failure can be repeated. */
export const eraseLabeling = async (store: Firestore, boardId: string, id: string, raters: string[]): Promise<void> => {
    const set = doc(store, 'boards', boardId, 'labelings', id);
    await Promise.all([...raters, 'final'].map(who => deleteDoc(doc(set, 'labels', who))));
    await drain(collection(set, 'extraction'));
    await drain(collection(set, 'content'));
    await deleteDoc(set);
};

/** Keep the parent (and thus the owner's access) until all children are gone. */
export async function purgeBoardData(
    db: Firestore, boardId: string, channelId: string | undefined,
    removeFiles: (files: MessageAttachment[]) => Promise<void>,
    sweep: (boardId: string, channelId?: string) => Promise<void>
) {
    const board = doc(db, 'boards', boardId);
    const channels = collection(board, 'channels');
    const target = channelId ? doc(channels, channelId) : board;
    await updateDoc(target, { deleting: true });

    const scoped = (name: string) => channelId
        ? query(collection(board, name), where('channelId', '==', channelId))
        : collection(board, name);
    const tasks = scoped('tasks');
    await stopTasks(tasks);

    async function clearChannel(channel: DocumentReference) {
        const messages = collection(channel, 'messages');
        for (const part of await filled([messages, collection(channel, 'memory'), collection(channel, 'drafts')])) {
            if (part === messages) await clearMessages(messages, boardId, channel.id, removeFiles);
            else await drain(part);
        }
    }

    // The worker drops a schedule's stored key once its document is gone.
    const parts = [tasks, scoped('notes'), scoped('schedules')];
    const labelings = collection(board, 'labelings');
    // The rest belongs to the whole board, not to one channel.
    if (!channelId) parts.push(labelings, ...['invites', 'decisions', 'papers', 'calcData', 'calculations', 'analyses', 'kbChunks', 'knowledge']
        .map(name => collection(board, name)));
    for (const part of await filled(parts)) {
        if (part === labelings) for (const set of (await getDocsFromServer(labelings)).docs) await eraseLabeling(db, boardId, set.id, set.data().raters);
        else await drain(part);
    }
    if (channelId) await clearChannel(target);
    else await drain(channels, channel => clearChannel(channel.ref));
    await sweep(boardId, channelId);
    await deleteDoc(target);
}
