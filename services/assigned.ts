import { getDoc, doc } from 'firebase/firestore';
import { db } from './firebase';
import { isOpen, type Labeling } from './labelingCore';
import { notifyPeople, type NoticePlace } from './mentionNotifications';

/**
 * Telling people that a labelling or a review waits for them. A notice names
 * the set and nothing else: what the other person chose stays blind. One that
 * cannot be sent never undoes the work it tells of.
 */

const windowOf = (set: Pick<Labeling, 'screen'>) => set.screen ? 'review' as const : 'labeling' as const;

export const notifyAssigned = (set: Pick<Labeling, 'title' | 'raters' | 'screen'>, place: NoticePlace): Promise<void> =>
    notifyPeople(set.raters, place, { kind: 'assigned', open: windowOf(set), text: set.title });

/** Who settles what the two disagreed on: the third person, or the other of the two. */
export const settlersOf = (set: Labeling): string[] => set.screen?.judge ? [set.screen.judge] : set.raters;

/** After handing in: if that was the second person and they differ, whoever settles it is told. */
export const notifyToSettle = async (boardId: string, id: string, place: NoticePlace): Promise<void> => {
    try {
        const at = doc(db, 'boards', boardId, 'labelings', id);
        const set = { ...(await getDoc(at)).data(), id } as Labeling;
        if (!isOpen(set)) return;
        const [first, second] = await Promise.all(set.raters.map(async who =>
            (await getDoc(doc(at, 'labels', who))).data()?.labels as number[]));
        if (!first.some((c, i) => c !== second[i])) return;
        await notifyPeople(settlersOf(set), place, { kind: 'settle', open: windowOf(set), text: set.title });
    } catch (error) {
        console.warn('[Assigned] Could not notify', error);
    }
};
