import { deleteField, doc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import type { RetentionDays } from './retentionCore';
import { callWorker } from './schedules';

/** Sets the term. The server keeps the owner's sign-in, sealed, to erase as them later. */
export const setRetention = (boardId: string, days: RetentionDays): Promise<unknown> =>
    callWorker('/retention', { boardId, days, refreshToken: auth.currentUser?.refreshToken });

/** Takes effect even when the server cannot be reached: it erases only by what the board says. */
export const stopRetention = async (boardId: string): Promise<void> => {
    await updateDoc(doc(db, 'boards', boardId), { retention: deleteField() });
    await callWorker('/retention', { boardId, days: null }).catch(() => { /* forgotten at its next date */ });
};
