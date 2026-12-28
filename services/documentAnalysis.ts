import { collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import { auth, db } from './firebase';
import { AISettings } from '../types';
import { complete, isFatalProviderError, modelOf } from './llm';
import { KnowledgeChunk, KnowledgeDoc } from './knowledgeCore';
import {
    ANALYST, DocumentAnalysis, Finding, MAX_FINDINGS, joinPrompt, partPrompt, partsOf, readPart, readSummary, requestsFor
} from './documentAnalysisCore';

/**
 * Analyses of knowledge base documents: boards/{id}/analyses/{docId}, one per
 * document, read by the board's members only. Nothing here touches the feed.
 */

const analysisRef = (boardId: string, docId: string) => doc(db, 'boards', boardId, 'analyses', docId);

export const subscribeToAnalysis = (
    boardId: string, docId: string,
    callback: (analysis: DocumentAnalysis | null) => void, onError: (error: Error) => void
) => onSnapshot(analysisRef(boardId, docId), snap => callback(snap.exists() ? snap.data() as DocumentAnalysis : null), onError);

export const getPassage = async (boardId: string, docId: string, index: number): Promise<KnowledgeChunk | null> => {
    const snap = await getDoc(doc(db, 'boards', boardId, 'kbChunks', `${docId}-${index}`));
    return snap.exists() ? snap.data() as KnowledgeChunk : null;
};

/** The passages a bot's citation names: several when documents share a title. */
export const passagesCited = async (boardId: string, title: string, index: number): Promise<KnowledgeChunk[]> => {
    const snap = await getDocs(query(collection(db, 'boards', boardId, 'kbChunks'), where('title', '==', title), where('index', '==', index)));
    return snap.docs.map(d => d.data() as KnowledgeChunk);
};

export const deleteAnalysis = (boardId: string, docId: string) => deleteDoc(analysisRef(boardId, docId));

/** Reads the whole document with the member's own model and saves the result for the board. */
export const analyzeDocument = async (
    boardId: string, source: KnowledgeDoc, settings: AISettings, language: string,
    signal: AbortSignal, onProgress: (done: number, total: number) => void
): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const snap = await getDocs(query(collection(db, 'boards', boardId, 'kbChunks'), where('docId', '==', source.id)));
    const parts = partsOf(snap.docs.map(d => ({ id: d.id, ...d.data() }) as KnowledgeChunk));
    if (!parts.length) throw new Error('empty_document');

    const total = requestsFor(snap.size);
    let model = modelOf(settings);
    const ask = async (prompt: string) => {
        const answer = await complete({
            messages: [{ role: 'system', content: ANALYST }, { role: 'user', content: prompt }],
            temperature: 0.2, json: true, signal
        }, settings);
        model = answer.model || model;
        return answer.content;
    };

    const summaries: string[] = [];
    const findings: Finding[] = [];
    let read = 0;
    let lastError: unknown;
    for (const [i, part] of parts.entries()) {
        onProgress(i, total);
        // A second try for an answer that is not the JSON asked for.
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const result = readPart(await ask(partPrompt(part, language)), part);
                if (!result) continue;
                summaries.push(result.summary);
                findings.push(...result.findings);
                read += part.length;
                break;
            } catch (error) {
                if (signal.aborted || isFatalProviderError(error)) throw error;
                lastError = error;
            }
        }
        signal.throwIfAborted();
    }
    if (!summaries.length) throw lastError ?? new Error('unreadable_answer');

    let summary = summaries[0];
    if (summaries.length > 1) {
        onProgress(parts.length, total);
        // Without the joined one, the parts' own summaries still say it all.
        const joined = await ask(joinPrompt(summaries, language)).then(readSummary).catch(error => {
            if (signal.aborted) throw error;
            return null;
        });
        summary = joined ?? summaries.join('\n\n').slice(0, 4000);
    }
    signal.throwIfAborted();

    const analysis: DocumentAnalysis = {
        docId: source.id, title: source.title, summary, findings: evenly(findings, MAX_FINDINGS),
        read, total: snap.size, model: model.slice(0, 200),
        createdBy: uid, createdByName: (settings.agentName || 'User').slice(0, 60), createdAt: Date.now()
    };
    await setDoc(analysisRef(boardId, source.id), analysis);
};

/** At most `max`, taken across the whole list, so the end of a long document is not cut off. */
export const evenly = <T>(items: T[], max: number): T[] =>
    items.length <= max ? items : Array.from({ length: max }, (_, i) => items[Math.floor(i * items.length / max)]);
