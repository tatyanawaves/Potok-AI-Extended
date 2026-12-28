import { arrayRemove, arrayUnion, collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, limit, onSnapshot, query, updateDoc, where, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { MAX_PAPERS, Paper, PaperData, cleanPaper, fromCsl, fromDataCite, identityOf, withoutDuplicates } from './papersCore';

/** The board's papers: boards/{id}/papers. Any member adds, marks as read and edits the shared note. */

const papersOf = (boardId: string) => collection(db, 'boards', boardId, 'papers');
const paperRef = (boardId: string, id: string) => doc(db, 'boards', boardId, 'papers', id);

export const subscribeToPapers = (boardId: string, callback: (papers: Paper[]) => void, onError: (error: Error) => void) =>
    onSnapshot(query(papersOf(boardId), limit(MAX_PAPERS + 50)), snap => callback(
        snap.docs.map(d => ({ ...d.data(), id: d.id }) as Paper).sort((a, b) => b.createdAt - a.createdAt)), onError);

/** Looks a DOI up in the public registries. Only the DOI itself is sent. */
export const lookUpDoi = async (doi: string): Promise<PaperData | null> => {
    const ask = async (url: string) => {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20_000) });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    };
    const id = encodeURIComponent(doi);
    const crossref = fromCsl((await ask(`https://api.crossref.org/works/${id}`))?.message);
    // arXiv, Zenodo and most data sets are registered with DataCite.
    const found = crossref ?? fromDataCite((await ask(`https://api.datacite.org/dois/${id}`))?.data?.attributes);
    return found && { ...found, doi };
};

const idFor = async (paper: PaperData): Promise<string> => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identityOf(paper)));
    return [...new Uint8Array(hash)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
};

/** Adds what the library lacks; says what was a duplicate and what did not fit. */
export const addPapers = async (
    boardId: string, found: PaperData[], have: Paper[], name: string
): Promise<{ added: number, duplicates: number, noRoom: number }> => {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not signed in');
    const { fresh, duplicates } = withoutDuplicates(found, have);
    const fitting = fresh.slice(0, Math.max(0, MAX_PAPERS - have.length));
    const now = Date.now();
    for (let i = 0; i < fitting.length; i += 200) {
        const batch = writeBatch(db);
        for (const [n, paper] of fitting.slice(i, i + 200).entries()) {
            batch.set(paperRef(boardId, await idFor(paper)), {
                ...paper, note: '', readBy: [], docId: '', addedBy: uid, addedByName: (name || 'User').slice(0, 60),
                // The file's own order survives in the list.
                createdAt: now - i - n
            });
        }
        await batch.commit();
    }
    return { added: fitting.length, duplicates, noRoom: fresh.length - fitting.length };
};

/** Adds one paper without loading the library. */
export const addOnePaper = async (boardId: string, found: PaperData, name: string): Promise<'added' | 'already' | 'full'> => {
    const paper = cleanPaper(found);
    if (!paper) throw new Error('No title');
    const [same, doi, count] = await Promise.all([
        getDoc(paperRef(boardId, await idFor(paper))),
        paper.doi ? getDocs(query(papersOf(boardId), where('doi', '==', paper.doi), limit(1))) : null,
        getCountFromServer(papersOf(boardId))
    ]);
    if (same.exists() || doi?.size) return 'already';
    if (count.data().count >= MAX_PAPERS) return 'full';
    await addPapers(boardId, [paper], [], name);
    return 'added';
};

export const markRead = (boardId: string, id: string, read: boolean) => {
    const uid = auth.currentUser!.uid;
    return updateDoc(paperRef(boardId, id), { readBy: read ? arrayUnion(uid) : arrayRemove(uid) });
};
export const savePaper = (boardId: string, id: string, change: { note?: string, docId?: string }) => updateDoc(paperRef(boardId, id), change);
export const deletePaper = (boardId: string, id: string) => deleteDoc(paperRef(boardId, id));
