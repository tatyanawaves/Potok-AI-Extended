import {
    collection, doc, getDoc, getDocs, addDoc, updateDoc, query, orderBy, limit, runTransaction
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { getMessagesSince, sendMessage } from './boards';
import { fetchAttachmentText, fetchAttachmentDataUrl } from './attachments';
import { isAuthentic } from './serverReplies';
import { McpClient, sameHttpOrigin } from './mcp';
import { readMcpTokens } from './mcpCredentials';
import { ChannelSummary, EMPTY_SUMMARY, MemoryNote } from './memoryCore';
import type { Paper } from './papersCore';
import type { DecisionVersion } from './decisionsCore';
import { AgentStore } from './runtime/store';
import { KnowledgeChunk, MAX_BOARD_CHUNKS } from './knowledgeCore';
import { say } from './uiMessages';

/** Knowledge passages per board, kept briefly: every turn reads them. */
const knowledgeCache = new Map<string, { at: number, chunks: KnowledgeChunk[] }>();
export const forgetKnowledge = (boardId: string) => knowledgeCache.delete(boardId);

/**
 * The agent runtime's storage in the browser: the Firestore web SDK, signed
 * in as the user. See ./runtime/store for why this is an interface.
 *
 *   boards/{boardId}/channels/{channelId}/memory/summary   running summary
 *   boards/{boardId}/notes/{noteId}                        durable notes
 */

export const summaryRef = (boardId: string, channelId: string) =>
    doc(db, 'boards', boardId, 'channels', channelId, 'memory', 'summary');

export const notesRef = (boardId: string) => collection(db, 'boards', boardId, 'notes');

// Notes are read on every bot turn; a meeting takes several turns in a row,
// so they are cached briefly rather than fetched each time.
const NOTES_TTL_MS = 30_000;
const notesCache = new Map<string, { at: number, notes: MemoryNote[] }>();

export const cacheNotes = (boardId: string, notes: MemoryNote[]) =>
    notesCache.set(boardId, { at: Date.now(), notes });

export const forgetNotes = (boardId: string) => notesCache.delete(boardId);

const PIPEDREAM_WORKER_URL: string = (import.meta.env.VITE_PIPEDREAM_WORKER_URL || '').replace(/\/$/, '');

/**
 * Tool servers for one run, as the account that started it. The Pipedream
 * bridge takes the caller's Firebase ID token; every other server a token the
 * user pasted, which never leaves the browser.
 */
function browserMcpClient() {
    const user = auth.currentUser;
    const tokens = user ? readMcpTokens(user.uid) : {};
    const assertAccount = () => {
        if (!user || auth.currentUser !== user) throw new Error(say().server.accountChanged);
        return user;
    };
    return new McpClient(async url => {
        const account = assertAccount();
        if (sameHttpOrigin(url, PIPEDREAM_WORKER_URL)) return account.getIdToken();
        if (tokens[url] !== readMcpTokens(account.uid)[url]) {
            throw new Error(say().server.mcpChanged);
        }
        return tokens[url]?.trim() || undefined;
    }, (url, init) => {
        assertAccount();
        return fetch(url, init);
    });
}

/** The store of one run, bound to whoever is signed in when it starts. */
export const firestoreStore = (): AgentStore => ({
    mcp: browserMcpClient(),
    scope: auth.currentUser?.uid,

    async getSummary(boardId, channelId) {
        const snap = await getDoc(summaryRef(boardId, channelId));
        return snap.exists() ? { ...EMPTY_SUMMARY, ...(snap.data() as ChannelSummary) } : EMPTY_SUMMARY;
    },

    async replaceSummary(boardId, channelId, expected, next) {
        return runTransaction(db, async tx => {
            const snap = await tx.get(summaryRef(boardId, channelId));
            const stored = snap.exists() ? (snap.data() as ChannelSummary).coveredUntil : 0;
            if (stored !== expected) return false;
            tx.set(summaryRef(boardId, channelId), next);
            return true;
        });
    },

    getMessagesSince,

    readAttachment: fetchAttachmentText,
    readAttachmentDataUrl: fetchAttachmentDataUrl,
    isAuthentic,

    async postMessage(message) {
        await sendMessage(message);
    },

    async loadNotes(boardId) {
        const cached = notesCache.get(boardId);
        if (cached && Date.now() - cached.at < NOTES_TTL_MS) return cached.notes;

        const snap = await getDocs(query(notesRef(boardId), orderBy('createdAt', 'desc'), limit(300)));
        const notes = snap.docs.map(d => ({ id: d.id, ...d.data() }) as MemoryNote);
        cacheNotes(boardId, notes);
        return notes;
    },

    async loadKnowledge(boardId) {
        const cached = knowledgeCache.get(boardId);
        if (cached && Date.now() - cached.at < NOTES_TTL_MS) return cached.chunks;
        const snap = await getDocs(query(collection(db, 'boards', boardId, 'kbChunks'), limit(MAX_BOARD_CHUNKS)));
        const chunks = snap.docs.map(d => ({ id: d.id, ...d.data() }) as KnowledgeChunk);
        knowledgeCache.set(boardId, { at: Date.now(), chunks });
        return chunks;
    },

    async loadResearch(boardId, latest) {
        const papersRef = collection(db, 'boards', boardId, 'papers'), decisionsRef = collection(db, 'boards', boardId, 'decisions');
        const [papers, decisions] = await Promise.all([
            getDocs(latest ? query(papersRef, orderBy('createdAt', 'desc'), limit(latest.papers)) : query(papersRef, limit(600))),
            getDocs(latest ? query(decisionsRef, orderBy('at', 'desc'), limit(latest.decisions)) : decisionsRef)
        ]);
        return {
            papers: papers.docs.map(d => ({ ...d.data(), id: d.id }) as Paper),
            decisions: decisions.docs.map(d => ({ ...d.data(), at: d.data().at?.toMillis?.() ?? Date.now() }) as DecisionVersion)
        };
    },

    async setChunkEmbedding(boardId, chunkId, embedding, model) {
        await updateDoc(doc(db, 'boards', boardId, 'kbChunks', chunkId), { embedding, embeddingModel: model });
    },

    async addNote(boardId, note) {
        const clean = Object.fromEntries(Object.entries(note).filter(([, v]) => v !== undefined));
        await addDoc(notesRef(boardId), { ...clean, createdAt: Date.now() });
        forgetNotes(boardId);
    },

    async setNoteEmbedding(boardId, noteId, embedding, model) {
        await updateDoc(doc(db, 'boards', boardId, 'notes', noteId), { embedding, embeddingModel: model });
    }
});
