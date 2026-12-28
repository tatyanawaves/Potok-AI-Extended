import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import type { AISettings, BoardMessage } from '../types';
import { auth, db } from './firebase';
import { complete } from './llm';
import {
    DecisionDraft, DecisionSource, DecisionText, DecisionVersion, SECRETARY, decisionsPrompt, readDecisions
} from './decisionsCore';

/** Versions of decisions: boards/{id}/decisions/{entry}_{version}, created once and never changed. */

const decisionsOf = (boardId: string) => collection(db, 'boards', boardId, 'decisions');

/** Versions shown; the board's archive holds them all. */
export const MAX_SHOWN = 1000;

export const subscribeToDecisions = (boardId: string, callback: (versions: DecisionVersion[]) => void, onError: (error: Error) => void) =>
    onSnapshot(query(decisionsOf(boardId), orderBy('at', 'desc'), limit(MAX_SHOWN)), snap => callback(snap.docs.map(d => {
        const data = d.data({ serverTimestamps: 'estimate' });
        return { ...data, at: data.at.toMillis() } as DecisionVersion;
    })), onError);

/** Writes a new decision, or the next version of `previous`; refused if someone wrote that version first. */
export const saveDecision = async (
    boardId: string, text: DecisionText, withdrawn: boolean, source: DecisionSource | null, name: string, previous?: DecisionVersion
): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const entry = previous?.entry ?? doc(decisionsOf(boardId)).id;
    const version = (previous?.version ?? 0) + 1;
    await setDoc(doc(decisionsOf(boardId), `${entry}_${version}`), {
        ...text, entry, version, withdrawn, source: previous ? previous.source : source,
        by: uid, byName: (name || 'User').slice(0, 60), at: serverTimestamp()
    });
};

/** Removes a decision with all its versions; the rules let only the board's owner. */
export const deleteDecision = async (boardId: string, entry: string): Promise<void> => {
    const versions = await getDocs(query(decisionsOf(boardId), where('entry', '==', entry)));
    for (let i = 0; i < versions.docs.length; i += 400) {
        const batch = writeBatch(db);
        versions.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
        await batch.commit();
    }
};

/** Asks the member's own model for decisions in a discussion. Nothing is saved. */
export const findDecisions = async (
    discussion: BoardMessage[], settings: AISettings, language: string, signal: AbortSignal
): Promise<DecisionDraft[]> => {
    // A second try for an answer that is not the JSON asked for.
    for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await complete({
            messages: [{ role: 'system', content: SECRETARY }, { role: 'user', content: decisionsPrompt(discussion, language) }],
            temperature: 0.1, json: true, signal
        }, settings);
        const drafts = readDecisions(answer.content, discussion);
        if (drafts) return drafts;
    }
    throw new Error('unreadable_answer');
};
