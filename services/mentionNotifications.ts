import { addDoc, collection, doc, limit, onSnapshot, orderBy, query, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { BoardMember } from '../types';
import { mentionedPeople, mentionLink } from './mentions';
import { say } from './uiMessages';

export { mentionedPeople, mentionLink };

/**
 * Telling a person they were @mentioned on a board. A notice goes into
 * users/{uid}/notifications, which only they read; the rules let a member
 * write one only for another member of the same board, in their own name.
 */

export interface MentionNotice {
    id: string;
    from: string;
    fromName: string;
    boardId: string;
    boardName: string;
    channelId: string;
    channelName: string;
    threadId?: string;
    /** Absent for an @mention. */
    kind?: 'assigned' | 'settle';
    /** The board's window that the notice leads to. */
    open?: 'labeling' | 'review';
    text: string;
    createdAt: number;
    read: boolean;
}

export const notifyMentioned = async (options: {
    people: BoardMember[];
    from: { id: string, name: string };
    board: { id: string, name: string };
    channel: { id: string, name: string };
    threadId?: string;
    text: string;
}): Promise<void> => {
    const { people, from, board, channel, threadId, text } = options;
    await Promise.all(people.map(person => addDoc(collection(db, 'users', person.id, 'notifications'), {
        from: from.id,
        fromName: from.name.slice(0, 80),
        boardId: board.id,
        boardName: board.name.slice(0, 120),
        channelId: channel.id,
        channelName: channel.name.slice(0, 80),
        ...(threadId ? { threadId } : {}),
        text: text.slice(0, 300),
        createdAt: Date.now(),
        read: false
    }).catch(error => console.warn('[Mentions] Could not notify', person.name, error))));
};

export interface NoticePlace {
    board: { id: string, name: string };
    channel: { id: string, name: string };
    /** The writer's name. */
    name: string;
}

/** A notice about work on the board, to everyone named but the writer. Never throws. */
export const notifyPeople = async (
    people: string[], { board, channel, name }: NoticePlace, notice: Required<Pick<MentionNotice, 'kind' | 'open' | 'text'>>
): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    await Promise.all(people.filter(id => id !== uid).map(id => addDoc(collection(db, 'users', id, 'notifications'), {
        from: uid, fromName: (name || 'User').slice(0, 80),
        boardId: board.id, boardName: board.name.slice(0, 120),
        channelId: channel.id, channelName: channel.name.slice(0, 80),
        ...notice, text: notice.text.slice(0, 300), createdAt: Date.now(), read: false
    }).catch(error => console.warn('[Assigned] Could not notify', id, error))));
};

/** What happened, in the reader's language; an @mention has its own words. */
export const noticePhrase = (n: Pick<MentionNotice, 'kind' | 'open'>, language?: string): string | null => {
    const t = say(language).boards;
    return n.kind === 'settle' ? t.toSettle : n.kind === 'assigned' ? n.open === 'review' ? t.toReview : t.toLabel : null;
};

export const subscribeToMentions = (uid: string, callback: (notices: MentionNotice[]) => void) =>
    onSnapshot(
        // Newest first and unread kept here: read == false plus an order would need a composite index.
        query(collection(db, 'users', uid, 'notifications'), orderBy('createdAt', 'desc'), limit(30)),
        snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }) as MentionNotice).filter(n => !n.read)),
        () => callback([])
    );

export const markMentionRead = (uid: string, id: string) =>
    updateDoc(doc(db, 'users', uid, 'notifications', id), { read: true });
