import {
    collection, deleteDoc, documentId, getDocsFromServer, limit, orderBy, query, startAfter, where
} from 'firebase/firestore';
import type { Query, QueryDocumentSnapshot } from 'firebase/firestore';
import type { Board, BoardChannel, BoardMessage } from '../types';
import { auth, db } from './firebase';
import { fetchAttachmentUrl, removeAttachments } from './attachments';
import { clearMessages, drain } from './boardCleanup';
import { calculationFrom } from './calculations';
import { labelingFrom } from './labeling';
import { extractionFrom } from './extraction';
import { joinParts } from './screeningCore';
import { isOpen } from './labelingCore';
import { forgetKnowledge } from './firestoreStore';
import { TASK_OVER } from './retentionCore';
import { BoardArchive, archiveTexts, safeName, uniqueNames } from './boardExportCore';

/** Taking a board's data out, and erasing part of it. Whole boards are deleted in ./boards. */

/** Attachments past this are listed in the archive, not put in it: it is built in memory. */
export const MAX_ARCHIVE_FILE_BYTES = 200 * 1024 * 1024;

/** Every document of a query, from the server and a page at a time. */
const readAll = async (source: Query, signal?: AbortSignal): Promise<any[]> => {
    const rows: any[] = [];
    let cursor: QueryDocumentSnapshot | undefined;
    for (;;) {
        signal?.throwIfAborted();
        const page = await getDocsFromServer(query(source, orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(300)));
        rows.push(...page.docs.map(d => ({ id: d.id, ...d.data() })));
        if (page.size < 300) return rows;
        cursor = page.docs[page.size - 1];
    }
};

const of = (boardId: string, ...path: string[]) => collection(db, 'boards', boardId, ...path);

export const exportBoard = async (
    board: Board, withFiles: boolean, signal: AbortSignal, onProgress: (done: string) => void
): Promise<{ blob: Blob, name: string, missing: number }> => {
    const boardId = board.id!;
    const load = (name: string) => readAll(of(boardId, name), signal);
    const [channels, notes, knowledge, passages, analyses, tasks, schedules, papers, decisions, labelings, calculations, calcData] = await Promise.all(
        ['channels', 'notes', 'knowledge', 'kbChunks', 'analyses', 'tasks', 'schedules', 'papers', 'decisions', 'labelings', 'calculations', 'calcData'].map(load));

    const archive: BoardArchive = { board, channels: [], notes, knowledge, passages, analyses, tasks, schedules, papers,
        decisions: decisions.map(d => ({ ...d, at: d.at.toMillis() })), labelings: [],
        calculations: calculations.map(calculationFrom), calcData };
    for (const row of labelings) {
        const set = labelingFrom(row.id, row);
        const content = await readAll(of(boardId, 'labelings', set.id, 'content'), signal);
        // Labels still being made are blind, for the archive too.
        const labels = isOpen(set) ? await readAll(of(boardId, 'labelings', set.id, 'labels'), signal) : [];
        const written = set.screen?.stage === 2 ? await readAll(of(boardId, 'labelings', set.id, 'extraction'), signal) : [];
        archive.labelings.push({
            set, items: joinParts(content), labels: Object.fromEntries(labels.map(l => [l.id, l.labels])),
            ...(written.length ? { extraction: extractionFrom(written.map(d => ({ id: d.id, data: d }))) } : {})
        });
    }
    for (const channel of channels as BoardChannel[]) {
        onProgress(`#${channel.name}`);
        const messages = await readAll(of(boardId, 'channels', channel.id!, 'messages'), signal) as BoardMessage[];
        messages.sort((x, y) => x.timestamp - y.timestamp);
        const memory = await readAll(of(boardId, 'channels', channel.id!, 'memory'), signal);
        archive.channels.push({ channel, messages, summary: memory[0] ?? null });
    }

    const attachments = [...new Map(archive.channels.flatMap(c => c.messages.flatMap(m => m.attachments ?? [])).map(f => [f.key, f])).values()];
    const files = new Map<string, string>();
    const missing: string[] = [];
    const entries: Record<string, Uint8Array> = {};
    const unique = uniqueNames();
    let bytes = 0;
    for (const [i, file] of attachments.entries()) {
        signal.throwIfAborted();
        if (!withFiles || bytes + (file.size || 0) > MAX_ARCHIVE_FILE_BYTES) { missing.push(file.name); continue; }
        onProgress(`📎 ${i + 1}/${attachments.length}`);
        try {
            const url = await fetchAttachmentUrl(file);
            try {
                const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
                const path = unique('files/', safeName(file.name));
                entries[path] = data;
                files.set(file.key, path);
                bytes += data.length;
            } finally { URL.revokeObjectURL(url); }
        } catch (error) {
            console.warn('[Export] Not included:', file.name, error);
            missing.push(file.name);
        }
    }

    const { strToU8, zipSync } = await import('fflate');
    const now = Date.now();
    signal.throwIfAborted();
    const zipped = zipSync({
        ...Object.fromEntries(Object.entries(archiveTexts(archive, files, missing, now)).map(([path, text]) => [path, strToU8(text)])),
        ...Object.fromEntries(Object.entries(entries).map(([path, data]) => [path, [data, { level: 0 }]]))
    } as Parameters<typeof zipSync>[0]);
    return {
        blob: new Blob([zipped as BlobPart], { type: 'application/zip' }),
        name: `${safeName(board.name)} ${new Date(now).toISOString().slice(0, 10)}.zip`,
        missing: withFiles ? missing.length : 0
    };
};

const mustOwn = (board: Board) => {
    if (board.ownerId !== auth.currentUser?.uid) throw new Error('Only the board owner can erase its data');
};

/**
 * Erases what was written before `cutoff` in every channel: messages with
 * their files, notes and finished tasks. The channels' summaries go whole,
 * since they retell the messages. Safe to repeat after a failure.
 */
export const eraseHistory = async (board: Board, cutoff: number): Promise<void> => {
    mustOwn(board);
    const boardId = board.id!;
    for (const channel of await readAll(of(boardId, 'channels'))) {
        await clearMessages(
            query(of(boardId, 'channels', channel.id, 'messages'), where('timestamp', '<', cutoff)),
            boardId, channel.id, removeAttachments);
        await drain(of(boardId, 'channels', channel.id, 'memory'));
    }
    await drain(query(of(boardId, 'notes'), where('createdAt', '<', cutoff)));
    const tasks = await getDocsFromServer(query(of(boardId, 'tasks'), where('createdAt', '<', cutoff)));
    // A task still at work is left alone: it would write itself back.
    for (const task of tasks.docs) {
        if (TASK_OVER.includes(task.data().status)) await deleteDoc(task.ref);
    }
};

/** Erases every document of the knowledge base with its passages and analysis. */
export const eraseKnowledge = async (board: Board): Promise<void> => {
    mustOwn(board);
    const boardId = board.id!;
    for (const name of ['analyses', 'kbChunks', 'knowledge']) await drain(of(boardId, name));
    forgetKnowledge(boardId);
};
