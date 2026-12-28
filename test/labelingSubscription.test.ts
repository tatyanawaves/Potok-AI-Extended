import { expect, it, vi } from 'vitest';

let send: (snap: unknown) => void;
vi.mock('../services/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../services/boardCleanup', () => ({ eraseLabeling: vi.fn() }));
vi.mock('firebase/firestore', () => ({
    collection: vi.fn(), doc: vi.fn(),
    onSnapshot: (_query: unknown, options: { includeMetadataChanges?: boolean }, next: (snap: unknown) => void) => {
        expect(options.includeMetadataChanges).toBe(true);
        send = next;
        return () => {};
    }
}));

it('counts a set as handed in only once the server has confirmed it', async () => {
    const { subscribeToLabelings } = await import('../services/labeling');
    const seen: string[][] = [];
    subscribeToLabelings('board', sets => seen.push(sets[0].done), () => {});
    const snap = (done: string[], hasPendingWrites: boolean) =>
        send({ docs: [{ id: 'set', data: () => ({ done }), metadata: { hasPendingWrites } }] });
    snap(['ann'], false);
    snap(['ann', 'bo'], true);
    snap(['ann', 'bo'], false);
    // Another change of one's own on the way does not take it back.
    snap(['ann', 'bo'], true);
    expect(seen).toEqual([['ann'], ['ann'], ['ann', 'bo'], ['ann', 'bo']]);
});
