import {
    arrayUnion, collection, deleteField, doc, getDoc, onSnapshot, serverTimestamp, setDoc, writeBatch
} from 'firebase/firestore';
import { eraseLabeling } from './boardCleanup';
import { auth, db } from './firebase';
import type { Labeling } from './labelingCore';

/**
 * boards/{id}/labelings/{set}, with content/items (the texts) and
 * labels/{uid} (one person's choices) and labels/final (what the two settled
 * on where they differed). The rules, not this file, keep the labels blind.
 */

const setsOf = (boardId: string) => collection(db, 'boards', boardId, 'labelings');
const setRef = (boardId: string, id: string) => doc(setsOf(boardId), id);
const itemsRef = (boardId: string, id: string) => doc(setsOf(boardId), id, 'content', 'items');
const labelsRef = (boardId: string, id: string, who: string) => doc(setsOf(boardId), id, 'labels', who);

export const labelingFrom = (id: string, data: any): Labeling => ({ ...data, id, createdAt: data.createdAt?.toMillis?.() ?? Date.now() });

export const subscribeToLabelings = (boardId: string, callback: (sets: Labeling[]) => void, onError: (error: Error) => void) =>
    onSnapshot(setsOf(boardId), snap => callback(snap.docs
        .map(d => labelingFrom(d.id, d.data({ serverTimestamps: 'estimate' })))
        .sort((a, b) => b.createdAt - a.createdAt)), onError);

export const createLabeling = async (
    boardId: string, set: Pick<Labeling, 'title' | 'instructions' | 'categories' | 'raters' | 'raterNames'>, items: string[], name: string
): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const id = doc(setsOf(boardId)).id;
    const batch = writeBatch(db);
    batch.set(setRef(boardId, id), {
        ...set, count: items.length, done: [], createdBy: uid, createdByName: (name || 'User').slice(0, 60), createdAt: serverTimestamp()
    });
    batch.set(itemsRef(boardId, id), { items });
    await batch.commit();
};

export const loadItems = async (boardId: string, id: string): Promise<string[]> =>
    (await getDoc(itemsRef(boardId, id))).data()?.items ?? [];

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

export const deleteLabeling = (boardId: string, set: Labeling): Promise<void> => eraseLabeling(db, boardId, set.id, set.raters);
