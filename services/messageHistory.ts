import { endAt, getDocsFromServer, limit, onSnapshot, orderBy, query, startAfter,
    type CollectionReference, type QueryDocumentSnapshot, type QueryConstraint } from 'firebase/firestore';

export type OlderPage = () => Promise<void>;
export type HistoryListener<T> = (rows: T[], older?: OlderPage) => void;

const RETRIES = 4;

/** Keep the expanded interval live so edits, removals and new arrivals agree at page boundaries. */
export function watchHistory<T>(ref: CollectionReference, size: number, publish: HistoryListener<T>,
    failed: () => void) {
    const ordered = query(ref, orderBy('timestamp', 'desc'));
    let stop = () => {};
    let closed = false;
    let finish: (() => void) | undefined;
    let received = false;
    let refusals = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function listen(bound: QueryConstraint, expanded: boolean, hasOlder: boolean) {
        stop();
        const ready = new Promise<void>(resolve => { finish = resolve; });
        stop = onSnapshot(query(ordered, bound), { includeMetadataChanges: true }, snap => {
            if (closed || (expanded && snap.metadata.fromCache)) return;
            received = true;
            const last = snap.docs.at(-1);
            const more = expanded ? hasOlder : snap.size >= size;
            const rows = snap.docs.map(d => ({ ...d.data(), id: d.id }) as T).reverse();
            publish(rows, more && last ? () => extend(last) : undefined);
            finish?.();
        }, error => {
            // A channel opened the moment it is created is refused until the
            // server has it (see ./listen), so the first refusals are retried.
            if (!closed && !received && error.code === 'permission-denied' && refusals < RETRIES) {
                retry = setTimeout(() => { if (!closed) listen(bound, expanded, hasOlder); }, 500 * ++refusals);
                return;
            }
            if (!closed) {
                if (error.code === 'permission-denied' || error.code === 'unauthenticated') publish([]);
                failed();
            }
            finish?.();
        });
        return ready;
    }
    async function extend(last: QueryDocumentSnapshot) {
        const page = await getDocsFromServer(query(ordered, startAfter(last), limit(size + 1)));
        if (closed) return;
        const boundary = page.docs[Math.min(page.size, size) - 1] ?? last;
        await listen(endAt(boundary), true, page.size > size);
    }
    listen(limit(size), false, false);
    return () => { closed = true; clearTimeout(retry); stop(); finish?.(); };
}
