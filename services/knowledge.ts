import {
    collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, onSnapshot, orderBy, query, where, writeBatch
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { AISettings } from '../types';
import { embed } from './llm';
import { packVector } from './memoryCore';
import { semanticSearchOn } from './runtime/memory';
import { forgetKnowledge } from './firestoreStore';
import { KnowledgeDoc, MAX_BOARD_CHUNKS, chunkText, chunkPages, titleOf } from './knowledgeCore';
import { say } from './uiMessages';

/**
 * The board's knowledge base in Firestore: boards/{id}/knowledge holds one
 * document per upload, boards/{id}/kbChunks its passages, which every turn
 * reads (services/knowledgeCore). Any member adds; the uploader or the board
 * owner removes.
 */

/** Largest file taken, before its text is extracted. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const EMBED_BATCH = 32;

export const subscribeToKnowledge = (boardId: string, callback: (docs: KnowledgeDoc[]) => void, onError = () => callback([])) =>
    onSnapshot(
        query(collection(db, 'boards', boardId, 'knowledge'), orderBy('createdAt', 'desc')),
        snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }) as KnowledgeDoc)),
        onError
    );

/** The document's passages, with pages where the format has them, and its length. */
const passagesOf = async (file: File): Promise<{ pieces: { text: string, page?: number }[], chars: number }> => {
    const binary = file.type === 'application/pdf' || /\.(pdf|docx)$/i.test(file.name);
    const split = (text: string) => ({ pieces: chunkText(text).map(t => ({ text: t })), chars: text.length });
    if (!binary) return split(await file.text());
    // pdfjs and mammoth are large; fetched only when a document is chosen.
    const { parseDocument } = await import('./documentParser');
    const { text, pages } = await parseDocument(file);
    return pages ? { pieces: chunkPages(pages), chars: text.length } : split(text);
};

/** Adds a file to the board's knowledge base; resolves to how many passages it became. */
export const addToKnowledge = async (
    boardId: string,
    file: File,
    settings: AISettings,
    onProgress?: (note: string) => void
): Promise<number> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const said = say(settings.language);
    if (file.size > MAX_UPLOAD_BYTES) throw new Error(said.files.tooBig(MAX_UPLOAD_BYTES / 1024 / 1024));

    onProgress?.(said.knowledge.reading);
    const { pieces, chars } = await passagesOf(file);
    if (!pieces.length) throw new Error(said.knowledge.noText);

    const chunksRef = collection(db, 'boards', boardId, 'kbChunks');
    const have = (await getCountFromServer(chunksRef)).data().count;
    if (have + pieces.length > MAX_BOARD_CHUNKS) {
        throw new Error(said.knowledge.full(MAX_BOARD_CHUNKS, have, pieces.length));
    }

    // Vectors now when an embedding model is set; otherwise words only, and
    // the passages get vectors later, when one is (runtime/memory).
    let vectors: (number[] | null)[] = pieces.map(() => null);
    const model = settings.embeddingModel?.trim();
    if (model && semanticSearchOn(settings)) {
        try {
            vectors = [];
            for (let i = 0; i < pieces.length; i += EMBED_BATCH) {
                onProgress?.(said.knowledge.embedding(i, pieces.length));
                vectors.push(...await embed(pieces.slice(i, i + EMBED_BATCH).map(p => p.text), settings));
            }
        } catch (error) {
            console.warn('[Knowledge] No vectors, words only:', error);
            vectors = pieces.map(() => null);
        }
    }

    onProgress?.(said.knowledge.saving);
    const docRef = doc(collection(db, 'boards', boardId, 'knowledge'));
    const title = titleOf(file.name);
    const now = Date.now();
    // A batch takes 500 writes; the meta document goes with the last one, so
    // a document is never listed with passages missing.
    const writes = pieces.map((piece, i) => ({ id: `${docRef.id}-${i + 1}`, data: {
        docId: docRef.id, title, index: i + 1, text: piece.text,
        ...(piece.page ? { page: piece.page } : {}),
        author: title, addedBy: uid, createdAt: now,
        ...(vectors[i] ? { embedding: packVector(vectors[i]!), embeddingModel: model } : {})
    } }));
    for (let i = 0; i < writes.length; i += 450) {
        const batch = writeBatch(db);
        for (const w of writes.slice(i, i + 450)) batch.set(doc(chunksRef, w.id), w.data);
        if (i + 450 >= writes.length) {
            batch.set(docRef, {
                title, chunks: pieces.length, chars,
                addedBy: uid, addedByName: (settings.agentName || 'User').slice(0, 60), createdAt: now
            });
        }
        await batch.commit();
    }
    forgetKnowledge(boardId);
    return pieces.length;
};

export const removeFromKnowledge = async (boardId: string, docId: string): Promise<void> => {
    // First, while the document still says who may remove it.
    const analysis = doc(db, 'boards', boardId, 'analyses', docId);
    if ((await getDoc(analysis)).exists()) await deleteDoc(analysis);
    const chunks = await getDocs(query(collection(db, 'boards', boardId, 'kbChunks'), where('docId', '==', docId)));
    const refs = [...chunks.docs.map(d => d.ref), doc(db, 'boards', boardId, 'knowledge', docId)];
    for (let i = 0; i < refs.length; i += 450) {
        const batch = writeBatch(db);
        refs.slice(i, i + 450).forEach(ref => batch.delete(ref));
        await batch.commit();
    }
    forgetKnowledge(boardId);
};
