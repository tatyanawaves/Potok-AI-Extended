import {
    arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, setDoc, writeBatch, type Firestore
} from 'firebase/firestore';

/**
 * Invite links to a board: /join/{boardId}/{token}.
 *
 * The token is the id of a document only the board's owner can create. Anyone
 * signed in who has the link may add themselves as an ordinary member until
 * it expires or the owner withdraws it; firestore.rules (joinsByInvite) checks
 * all of that. The connection is passed in so the rules tests run this code.
 */
export const INVITE_DAYS = 7;
const DAY = 86_400_000;

export interface BoardInvite {
    token: string;
    boardName: string;
    invitedBy: string;
    createdAt: number;
    expiresAt: number;
}

const invitesOf = (db: Firestore, boardId: string) => collection(db, 'boards', boardId, 'invites');

export const inviteUrl = (origin: string, boardId: string, token: string) =>
    `${origin}/join/${encodeURIComponent(boardId)}/${encodeURIComponent(token)}`;

/** The board's current link, or a new one when none has over a day left. */
export const openInvite = async (
    db: Firestore, board: { id: string, name: string }, invitedBy: string, now = Date.now()
): Promise<BoardInvite> => {
    const existing = (await getDocs(invitesOf(db, board.id))).docs
        .map(d => ({ token: d.id, ...d.data() }) as BoardInvite);
    const current = existing.find(i => i.expiresAt > now + DAY);
    if (current) return current;

    // Firestore's own ids are 20 random characters: too many to guess.
    const ref = doc(invitesOf(db, board.id));
    const invite = {
        boardName: board.name.slice(0, 200), invitedBy: invitedBy.slice(0, 100),
        createdAt: now, expiresAt: now + INVITE_DAYS * DAY
    };
    await setDoc(ref, invite);
    await Promise.all(existing.filter(i => i.expiresAt <= now).map(i => deleteDoc(doc(invitesOf(db, board.id), i.token))));
    return { token: ref.id, ...invite };
};

/** The working link of a board, live: it also goes when a member is removed. */
export const watchInvite = (db: Firestore, boardId: string, callback: (invite: BoardInvite | null) => void) =>
    onSnapshot(invitesOf(db, boardId), ({ docs }) => {
        const now = Date.now();
        const open = docs.map(d => ({ token: d.id, ...d.data() }) as BoardInvite).filter(i => i.expiresAt > now);
        callback(open.sort((a, b) => b.expiresAt - a.expiresAt)[0] || null);
    }, error => console.error('[Boards] Invite subscription error:', error));

/** Every link to the board stops working. */
export const withdrawInvites = async (db: Firestore, boardId: string) => {
    const { docs } = await getDocs(invitesOf(db, boardId));
    await Promise.all(docs.map(d => deleteDoc(d.ref)));
};

/** The invite behind a link, or null when it is gone or out of date. */
export const readInvite = async (db: Firestore, boardId: string, token: string): Promise<BoardInvite | null> => {
    const snapshot = await getDoc(doc(invitesOf(db, boardId), token));
    const invite = snapshot.exists() ? { token, ...snapshot.data() } as BoardInvite : null;
    return invite && invite.expiresAt > Date.now() ? invite : null;
};

export const joinBoard = async (db: Firestore, boardId: string, token: string, me: { id: string, name: string }) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', me.id, 'private', 'boardInvite'), { token });
    batch.update(doc(db, 'boards', boardId), {
        members: arrayUnion({ id: me.id, name: me.name.slice(0, 100), type: 'human', role: 'member', addedAt: Date.now() }),
        memberIds: arrayUnion(me.id)
    });
    await batch.commit();
};
