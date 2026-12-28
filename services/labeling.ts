import {
    arrayUnion, collection, deleteField, doc, getDocs, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch, type WriteBatch
} from 'firebase/firestore';
import { eraseLabeling } from './boardCleanup';
import { auth, db } from './firebase';
import type { Labeling } from './labelingCore';
import type { PaperData } from './papersCore';
import { inParts, joinParts, type ScreenSet } from './screeningCore';

/**
 * boards/{id}/labelings/{set}, with content/items (the texts; items1 and so on
 * when they do not fit one document) and
 * labels/{uid} (one person's choices) and labels/final (what the two settled
 * on where they differed). The rules, not this file, keep the labels blind.
 */

const setsOf = (boardId: string) => collection(db, 'boards', boardId, 'labelings');
const setRef = (boardId: string, id: string) => doc(setsOf(boardId), id);
const labelsRef = (boardId: string, id: string, who: string) => doc(setsOf(boardId), id, 'labels', who);

export const labelingFrom = (id: string, data: any): Labeling => ({ ...data, id, createdAt: data.createdAt?.toMillis?.() ?? Date.now() });

export const subscribeToLabelings = (boardId: string, callback: (sets: Labeling[]) => void, onError: (error: Error) => void) => {
    // Handing in shows here before the server has it, and until it does the
    // rules refuse the other person's labels. So `done` is what is confirmed.
    const confirmed = new Map<string, string[]>();
    return onSnapshot(setsOf(boardId), { includeMetadataChanges: true }, snap => callback(snap.docs
        .map(d => {
            const set = labelingFrom(d.id, d.data({ serverTimestamps: 'estimate' }));
            if (!d.metadata.hasPendingWrites) confirmed.set(d.id, set.done);
            return { ...set, done: confirmed.get(d.id) ?? [] };
        })
        .sort((a, b) => b.createdAt - a.createdAt)), onError);
};

type NewSet = Pick<Labeling, 'title' | 'instructions' | 'categories' | 'raters' | 'raterNames' | 'screen'>;

/** Puts a set with its texts or papers into a batch; returns the set's id. */
const addSet = (batch: WriteBatch, boardId: string, set: NewSet, items: unknown[], name: string): string => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const ref = doc(setsOf(boardId));
    batch.set(ref, {
        ...set, count: items.length, done: [], createdBy: uid, createdByName: (name || 'User').slice(0, 60), createdAt: serverTimestamp()
    });
    (set.screen ? inParts(items) : [items]).forEach((part, i) => batch.set(doc(ref, 'content', `items${i || ''}`), { items: part }));
    return ref.id;
};

export const createLabeling = async (
    boardId: string, set: NewSet, items: string[] | PaperData[], name: string
): Promise<void> => {
    const batch = writeBatch(db);
    addSet(batch, boardId, set, items, name);
    await batch.commit();
};

/** Begins reading in full what the first stage left, and closes that stage. */
export const beginFullText = async (boardId: string, first: ScreenSet, categories: string[], left: PaperData[], name: string): Promise<void> => {
    const batch = writeBatch(db);
    const next = addSet(batch, boardId, {
        title: first.title, instructions: first.instructions, categories, raters: first.raters, raterNames: first.raterNames,
        screen: { ...first.screen, stage: 2 }
    }, left, name);
    batch.update(setRef(boardId, first.id), { next });
    await batch.commit();
};

export const loadItems = async <T = string>(boardId: string, id: string): Promise<T[]> =>
    joinParts((await getDocs(collection(setRef(boardId, id), 'content'))).docs.map(d => ({ id: d.id, items: d.data().items })));

/** One person's labels; null while there are none. */
export const subscribeToLabels = (
    boardId: string, id: string, uid: string, callback: (labels: number[] | null) => void, onError: (error: Error) => void
) => onSnapshot(labelsRef(boardId, id, uid), snap => callback(snap.data()?.labels ?? null), onError);

export const saveLabels = (boardId: string, id: string, labels: number[]): Promise<void> =>
    setDoc(labelsRef(boardId, id, auth.currentUser!.uid), { labels });

/** Hands the labels in: from here on they cannot be changed. */
export const finishLabeling = async (boardId: string, id: string, labels: number[]): Promise<void> => {
    const uid = auth.currentUser!.uid;
    const batch = writeBatch(db);
    batch.set(labelsRef(boardId, id, uid), { labels });
    batch.update(setRef(boardId, id), { done: arrayUnion(uid) });
    await batch.commit();
};

export const subscribeToSettled = (
    boardId: string, id: string, callback: (settled: Record<string, number>) => void, onError: (error: Error) => void
) => onSnapshot(labelsRef(boardId, id, 'final'), snap => callback(snap.data()?.labels ?? {}), onError);

export const settle = (boardId: string, id: string, index: number, category: number | null): Promise<void> =>
    setDoc(labelsRef(boardId, id, 'final'), { labels: { [index]: category ?? deleteField() } }, { merge: true });

/** null: as many as there are papers, or not said. */
export const setStudies = (boardId: string, id: string, studies: number | null): Promise<void> =>
    updateDoc(setRef(boardId, id), { studies: studies ?? deleteField() });

export const deleteLabeling = (boardId: string, set: Labeling): Promise<void> => eraseLabeling(db, boardId, set.id, set.raters);
