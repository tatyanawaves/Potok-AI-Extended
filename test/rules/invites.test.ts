import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { arrayUnion, collection, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { joinBoard, openInvite, readInvite, withdrawInvites } from '../../services/invites';

const PROJECT = 'demo-invites-test';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const DAY = 86_400_000;
let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: PROJECT,
        firestore: { rules: readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'), host: HOST, port: Number(PORT) }
    });
});
afterAll(async () => { await env?.cleanup(); });

const as = (uid: string): any => env.authenticatedContext(uid).firestore();
const admin = (work: (db: any) => Promise<unknown>) => env.withSecurityRulesDisabled(c => work(c.firestore()).then(() => undefined));
const human = (id: string, role = 'member') => ({ id, name: id, type: 'human', role, addedAt: 1 });
const BOARD = { id: 'b1', name: 'Проект' };
const board = async (): Promise<any> => {
    let data: any;
    await admin(async db => { data = (await getDoc(doc(db, 'boards/b1'))).data(); });
    return data;
};

beforeEach(async () => {
    await env.clearFirestore();
    await admin(async db => {
        await setDoc(doc(db, 'boards/b1'), {
            name: BOARD.name, ownerId: 'owner', members: [human('owner', 'owner'), human('alice')], memberIds: ['owner', 'alice'], createdAt: 1
        });
        await setDoc(doc(db, 'boards/b2'), {
            name: 'Чужая', ownerId: 'eve', members: [human('eve', 'owner')], memberIds: ['eve'], createdAt: 1
        });
    });
});

describe('invite links', () => {
    it('bring a stranger onto the board as an ordinary member', async () => {
        const { token } = await openInvite(as('owner'), BOARD, 'owner');
        const dave = as('dave');
        await assertFails(getDoc(doc(dave, 'boards/b1')));
        expect((await readInvite(dave, 'b1', token))?.boardName).toBe('Проект');
        await assertSucceeds(joinBoard(dave, 'b1', token, { id: 'dave', name: 'Dave' }));
        await assertSucceeds(getDoc(doc(dave, 'boards/b1')));
        const after = await board();
        expect(after.memberIds).toEqual(['owner', 'alice', 'dave']);
        expect(after.members[2]).toMatchObject({ id: 'dave', name: 'Dave', type: 'human', role: 'member' });
        // The secret stays out of what every member can read.
        expect(JSON.stringify(after)).not.toContain(token);
    });

    it('serve several people, and are reused rather than multiplied', async () => {
        const first = await openInvite(as('owner'), BOARD, 'owner');
        expect((await openInvite(as('owner'), BOARD, 'owner')).token).toBe(first.token);
        await joinBoard(as('dave'), 'b1', first.token, { id: 'dave', name: 'Dave' });
        await assertSucceeds(joinBoard(as('erin'), 'b1', first.token, { id: 'erin', name: 'Erin' }));
        await assertFails(joinBoard(as('dave'), 'b1', first.token, { id: 'dave', name: 'Dave again' }));
    });

    it('stop working once withdrawn or expired', async () => {
        const { token } = await openInvite(as('owner'), BOARD, 'owner');
        await withdrawInvites(as('owner'), 'b1');
        expect(await readInvite(as('dave'), 'b1', token)).toBeNull();
        await assertFails(joinBoard(as('dave'), 'b1', token, { id: 'dave', name: 'Dave' }));

        await admin(db => setDoc(doc(db, 'boards/b1/invites/expired-token-1234567'), { boardName: 'x', invitedBy: 'x', createdAt: 1, expiresAt: Date.now() - 1000 }));
        await assertFails(joinBoard(as('dave'), 'b1', 'expired-token-1234567', { id: 'dave', name: 'Dave' }));
    });

    it('open only their own board, and nothing without a token', async () => {
        const { token } = await openInvite(as('eve'), { id: 'b2', name: 'Чужая' }, 'eve');
        await assertFails(joinBoard(as('dave'), 'b1', token, { id: 'dave', name: 'Dave' }));
        await assertFails(joinBoard(as('dave'), 'b1', 'made-up-token-12345678', { id: 'dave', name: 'Dave' }));
        await assertFails(updateDoc(doc(as('dave'), 'boards/b1'), { members: arrayUnion(human('dave')), memberIds: arrayUnion('dave') }));
    });

    it('grant nothing beyond joining as oneself', async () => {
        const { token } = await openInvite(as('owner'), BOARD, 'owner');
        const attempt = (change: Record<string, unknown>) => {
            const db = as('dave');
            const batch = writeBatch(db);
            batch.set(doc(db, 'users/dave/private/boardInvite'), { token });
            batch.update(doc(db, 'boards/b1'), change);
            return batch.commit();
        };
        const me = human('dave');
        const roster = [human('owner', 'owner'), human('alice')];
        const ids = arrayUnion('dave');
        await assertFails(attempt({ members: arrayUnion(human('dave', 'owner')), memberIds: ids }));
        await assertFails(attempt({ members: arrayUnion({ ...me, type: 'bot' }), memberIds: ids }));
        await assertFails(attempt({ members: arrayUnion({ ...me, systemPrompt: 'x' }), memberIds: ids }));
        await assertFails(attempt({ members: arrayUnion(human('mallory')), memberIds: arrayUnion('mallory') }));
        await assertFails(attempt({ members: arrayUnion(me, human('mallory')), memberIds: arrayUnion('dave', 'mallory') }));
        await assertFails(attempt({ members: [roster[0], me], memberIds: ['owner', 'dave'] }));
        await assertFails(attempt({ members: arrayUnion(me), memberIds: ids, ownerId: 'dave' }));
        await assertFails(attempt({ members: arrayUnion(me), memberIds: ids, name: 'Моя' }));
        await assertSucceeds(attempt({ members: arrayUnion(me), memberIds: ids }));
    });

    it('do not admit anyone to a board being deleted', async () => {
        const { token } = await openInvite(as('owner'), BOARD, 'owner');
        await admin(db => updateDoc(doc(db, 'boards/b1'), { deleting: true }));
        await assertFails(joinBoard(as('dave'), 'b1', token, { id: 'dave', name: 'Dave' }));
    });

    it('are made, listed and withdrawn by the owner alone, for days rather than years', async () => {
        await assertFails(openInvite(as('alice'), BOARD, 'alice'));
        await openInvite(as('owner'), BOARD, 'owner');
        await assertFails(getDocs(collection(as('alice'), 'boards/b1/invites')));
        await assertFails(withdrawInvites(as('dave'), 'b1'));
        await assertFails(setDoc(doc(as('owner'), 'boards/b1/invites/abcdefghijklmnopqrstu'), {
            boardName: 'x', invitedBy: 'x', createdAt: 1, expiresAt: Date.now() + 30 * DAY
        }));
        await assertFails(setDoc(doc(as('owner'), 'boards/b1/invites/short'), {
            boardName: 'x', invitedBy: 'x', createdAt: 1, expiresAt: Date.now() + DAY
        }));
    });
});
