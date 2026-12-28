import {
    collection, deleteDoc, doc, getDocsFromServer, limit, query, startAfter,
    updateDoc, where, writeBatch
} from 'firebase/firestore';
import type { DocumentReference, Firestore, Query, QueryDocumentSnapshot } from 'firebase/firestore';
import type { MessageAttachment } from '../types';

const PAGE_SIZE = 40;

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
    const files: MessageAttachment[] = message.data().attachments || [];
    // References in a message cannot authorize cleanup in another board or DM.
    const prefix = `board/${boardId}/`;
    await removeFiles(files.filter(({ key }) => key.startsWith(prefix) && (
        !key.slice(prefix.length).includes('/') || key.startsWith(`${prefix}channels/${channelId}/`)
    )));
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
                active = true;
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
        if (Date.now() >= deadline) throw new Error('Задачи ещё останавливаются. Повторите удаление после их завершения.');
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}

/** A labelling's parts are removed by name: unfinished labels cannot even be listed. The set goes last, so a failure can be repeated. */
export const eraseLabeling = async (store: Firestore, boardId: string, id: string, raters: string[]): Promise<void> => {
    const set = doc(store, 'boards', boardId, 'labelings', id);
    await Promise.all([...raters, 'final'].map(who => deleteDoc(doc(set, 'labels', who))));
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
        await clearMessages(collection(channel, 'messages'), boardId, channel.id, removeFiles);
        await drain(collection(channel, 'memory'));
        await drain(collection(channel, 'drafts'));
    }

    await drain(tasks);
    await drain(scoped('notes'));
    // The worker drops a schedule's stored key once its document is gone.
    await drain(scoped('schedules'));
    // The knowledge base belongs to the whole board, not to one channel.
    if (!channelId) {
        await drain(collection(board, 'invites'));
        await drain(collection(board, 'decisions'));
        await drain(collection(board, 'papers'));
        await drain(collection(board, 'calcData'));
        await drain(collection(board, 'calculations'));
        for (const set of (await getDocsFromServer(collection(board, 'labelings'))).docs) await eraseLabeling(db, boardId, set.id, set.data().raters);
        await drain(collection(board, 'analyses'));
        await drain(collection(board, 'kbChunks'));
        await drain(collection(board, 'knowledge'));
    }
    if (channelId) await clearChannel(target);
    else await drain(channels, channel => clearChannel(channel.ref));
    await sweep(boardId, channelId);
    await deleteDoc(target);
}
