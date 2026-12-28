import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { ENGINE, type CalcText, type CalcVersion } from './calcCore';

/**
 * boards/{id}/calculations/{entry}_{version} and the tables they use,
 * boards/{id}/calcData/{entry}_{SHA-256 of the text}. A version never changes:
 * a correction is the next version. Others add only their own check to it.
 */

const versionsOf = (boardId: string) => collection(db, 'boards', boardId, 'calculations');
const dataRef = (boardId: string, entry: string, dataId: string) => doc(db, 'boards', boardId, 'calcData', `${entry}_${dataId}`);
const versionRef = (boardId: string, v: Pick<CalcVersion, 'entry' | 'version'>) => doc(versionsOf(boardId), `${v.entry}_${v.version}`);

/** A stored version with its times in milliseconds. */
export const calculationFrom = (data: any): CalcVersion => ({
    ...data, at: data.at?.toMillis?.() ?? Date.now(),
    checks: Object.fromEntries(Object.entries<any>(data.checks ?? {}).map(([uid, c]) => [uid, { ...c, at: c.at?.toMillis?.() ?? Date.now() }]))
});

export const subscribeToCalculations = (boardId: string, callback: (versions: CalcVersion[]) => void, onError: (error: Error) => void) =>
    onSnapshot(versionsOf(boardId), snap => callback(snap.docs.map(d => calculationFrom(d.data({ serverTimestamps: 'estimate' })))), onError);

export const hashOf = async (text: string): Promise<string> =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Saves a new calculation, or the version after `previous`; `data` is the table's text, '' for none. */
export const saveCalculation = async (
    boardId: string, fields: Omit<CalcText, 'dataId'>, result: number, data: string, name: string, previous?: CalcVersion[]
): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const entry = previous?.[0].entry ?? doc(versionsOf(boardId)).id;
    const version = (previous?.[0].version ?? 0) + 1;
    const dataId = data ? await hashOf(data) : '';
    const { chart, ...text } = fields;
    const batch = writeBatch(db);
    if (dataId && !previous?.some(v => v.dataId === dataId)) {
        batch.set(dataRef(boardId, entry, dataId), { text: data, by: uid, at: serverTimestamp() });
    }
    batch.set(versionRef(boardId, { entry, version }), {
        ...text, ...(data && chart ? { chart } : {}), dataName: data ? fields.dataName : '', dataId, entry, version, result, engine: ENGINE,
        by: uid, byName: (name || 'User').slice(0, 60), at: serverTimestamp(), checks: {}
    });
    await batch.commit();
};

/** The table a version was worked out from; throws `changedMessage` when it is not that table any more. */
export const loadCalcData = async (boardId: string, v: CalcVersion, changedMessage: string): Promise<string> => {
    if (!v.dataId) return '';
    const text = (await getDoc(dataRef(boardId, v.entry, v.dataId))).data()?.text;
    if (typeof text !== 'string' || await hashOf(text) !== v.dataId) throw new Error(changedMessage);
    return text;
};

/** Records what the signed-in person, not the author, got on repeating a version. */
export const recordCheck = (boardId: string, v: CalcVersion, result: number, name: string): Promise<void> =>
    updateDoc(versionRef(boardId, v), { [`checks.${auth.currentUser!.uid}`]: { name: (name || 'User').slice(0, 60), at: serverTimestamp(), result } });

/** Removes a calculation with its versions and tables; the board owner only. */
export const deleteCalculation = async (boardId: string, entry: string): Promise<void> => {
    const versions = await getDocs(query(versionsOf(boardId), where('entry', '==', entry)));
    const batch = writeBatch(db);
    for (const id of new Set(versions.docs.map(d => d.data().dataId as string).filter(Boolean))) batch.delete(dataRef(boardId, entry, id));
    versions.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
};
