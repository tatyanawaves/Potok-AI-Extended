import { beforeEach, expect, it, vi } from 'vitest';

const sent: { to: string, notice: any }[] = [];
let docs: Record<string, any> = {};
vi.mock('../services/firebase', () => ({ db: {}, auth: { currentUser: { uid: 'ann' } } }));
vi.mock('firebase/firestore', async original => ({
    ...await original<object>(),
    collection: (_: unknown, ...path: string[]) => path.join('/'),
    doc: (base: any, ...path: string[]) => [typeof base === 'string' ? base : '', ...path].filter(Boolean).join('/'),
    getDoc: async (at: string) => ({ data: () => docs[at] }),
    addDoc: async (path: string, notice: any) => { sent.push({ to: path.split('/')[1], notice }); }
}));

import { notifyAssigned, notifyToSettle } from '../services/assigned';
import { noticePhrase } from '../services/mentionNotifications';

const place = { board: { id: 'b', name: 'Обзор' }, channel: { id: 'c', name: 'general' }, name: 'Аня' };
const screen = { stage: 1 as const, judge: 'jan', judgeName: 'Ян', sources: [], duplicates: 0, reasons: ['r'] };
const put = (set: object, first: number[], second: number[]) => {
    docs = { 'boards/b/labelings/s': { title: 'Тон', raters: ['ann', 'bob'], ...set }, 'boards/b/labelings/s/labels/ann': { labels: first }, 'boards/b/labelings/s/labels/bob': { labels: second } };
};
beforeEach(() => { sent.length = 0; });

it('tells the other person, not the one who set the work', async () => {
    await notifyAssigned({ title: 'Тон', raters: ['ann', 'bob'] }, place);
    await notifyAssigned({ title: 'Сон', raters: ['bob', 'eve'], screen }, place);
    expect(sent.map(s => [s.to, s.notice.open, s.notice.text, s.notice.from])).toEqual([
        ['bob', 'labeling', 'Тон', 'ann'], ['bob', 'review', 'Сон', 'ann'], ['eve', 'review', 'Сон', 'ann']]);
});

it('calls whoever settles only when both are done and differ', async () => {
    put({ done: ['ann'], screen }, [0, 1], [0, 0]);
    await notifyToSettle('b', 's', place);
    put({ done: ['ann', 'bob'], screen }, [0, 1], [0, 1]);
    await notifyToSettle('b', 's', place);
    expect(sent).toEqual([]);
    put({ done: ['ann', 'bob'], screen }, [0, 1], [0, 0]);
    await notifyToSettle('b', 's', place);
    put({ done: ['ann', 'bob'] }, [0, 1], [0, 0]);
    await notifyToSettle('b', 's', place);
    expect(sent.map(s => [s.to, s.notice.kind, s.notice.open])).toEqual([['jan', 'settle', 'review'], ['bob', 'settle', 'labeling']]);
    // Nothing of what anyone chose is in the notice.
    expect(JSON.stringify(sent)).not.toContain('labels');
});

it('words each notice in every language', () => {
    for (const language of ['ru', 'en', 'kk']) {
        const said = [{ kind: 'assigned', open: 'labeling' }, { kind: 'assigned', open: 'review' }, { kind: 'settle', open: 'review' }].map(n => noticePhrase(n as any, language));
        expect(new Set(said).size).toBe(3);
        expect(said.every(Boolean)).toBe(true);
    }
    expect(noticePhrase({})).toBeNull();
});
