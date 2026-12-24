import { expect, it, vi } from 'vitest';
import { searchProfiles } from '../services/firebase';

const { read, cursor } = vi.hoisted(() => ({ read: vi.fn(), cursor: vi.fn() }));
vi.mock('firebase/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(), connectAuthEmulator: vi.fn(), GoogleAuthProvider: class { setCustomParameters() {} }, TwitterAuthProvider: class {}
}));
vi.mock('firebase/analytics', () => ({ getAnalytics: vi.fn() }));
vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(), connectFirestoreEmulator: vi.fn(), collection: vi.fn(),
    getDocs: read, query: (...args: unknown[]) => args, orderBy: vi.fn(), documentId: vi.fn(),
    limit: vi.fn(), startAfter: cursor
}));

function profile(id: string, agentName: string) {
    return { id, data: () => ({ agentName, uid: 'stored-value' }) };
}

it('finds same-name profiles beyond the first 200 by a case-insensitive Cyrillic substring', async () => {
    const docs = Array.from({ length: 200 }, (_, i) => profile(String(i), 'First page'));
    read.mockResolvedValueOnce({ docs, size: docs.length });
    const older = [profile('201', 'Альфа'), profile('202', 'Альфа'), profile('203', 'Альфа')];
    read.mockResolvedValueOnce({ docs: older, size: older.length });
    expect((await searchProfiles(' ЛЬФ ', '203')).map(user => user.uid)).toEqual(['201', '202']);
    expect(cursor).toHaveBeenCalledWith(docs[199]);
});

it('stops reading additional pages when the search is cancelled', async () => {
    read.mockClear();
    const request = new AbortController();
    read.mockImplementationOnce(async () => {
        request.abort();
        return { docs: [], size: 200 };
    });
    await expect(searchProfiles('old term', undefined, request.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledTimes(1);
});

