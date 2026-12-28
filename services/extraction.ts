import { collection, doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { rowId, type Cell, type Column, type Row } from './extractionCore';

/** boards/{id}/labelings/{second stage}/extraction: `columns`, and r{n} for each paper. */

const partsOf = (boardId: string, id: string) => collection(db, 'boards', boardId, 'labelings', id, 'extraction');

export interface Extraction { columns: Column[] | null; rows: Record<string, Row> }

export const extractionFrom = (docs: { id: string, data: any }[]): Extraction => ({
    columns: docs.find(d => d.id === 'columns')?.data.columns ?? null,
    rows: Object.fromEntries(docs.filter(d => d.id !== 'columns').map(d => [d.id, { ...d.data, at: d.data.at?.toMillis?.() ?? 0 }]))
});

export const subscribeToExtraction = (boardId: string, id: string, callback: (now: Extraction) => void, onError: (error: Error) => void) =>
    onSnapshot(partsOf(boardId, id), snap => callback(extractionFrom(snap.docs.map(d => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) })))), onError);

/** Two people can change the columns at once: the change is made to what is there now. */
export const changeColumns = (boardId: string, id: string, change: (now: Column[]) => Column[]): Promise<void> =>
    runTransaction(db, async t => {
        const at = doc(partsOf(boardId, id), 'columns');
        t.set(at, { columns: change((await t.get(at)).data()?.columns ?? []) });
    });

/** Only this cell is written, so two people can fill in one paper together. */
export const saveCell = (boardId: string, id: string, index: number, column: string, cell: Cell, name: string): Promise<void> =>
    setDoc(doc(partsOf(boardId, id), rowId(index)), {
        cells: { [column]: { text: cell.text, where: cell.where } }, last: column,
        by: auth.currentUser!.uid, byName: (name || 'User').slice(0, 60), at: serverTimestamp()
    }, { merge: true });
