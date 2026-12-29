import { purgeBoardData } from '../services/boardCleanup.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase/app';
import {
    connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, setDoc,
    serverTimestamp, setLogLevel, updateDoc, writeBatch
} from 'firebase/firestore';

const endpoint = process.env.FIRESTORE_EMULATOR_HOST || '';
assert.match(endpoint, /^(localhost|127\.0\.0\.1):\d+$/);
const [host, port] = endpoint.split(':');
const projectId = 'demo-potok';
const fixture = randomUUID();
const apps = [];
setLogLevel('silent');

function client(uid) {
    const app = initializeApp({ projectId }, uid);
    apps.push(app);
    const db = getFirestore(app);
    connectFirestoreEmulator(db, host, Number(port), { mockUserToken: { sub: uid } });
    return db;
}

const denied = operation => assert.rejects(operation, { code: 'permission-denied' });
try {
    const owner = client('owner');
    const reader = client('reader');
    const outsider = client('outsider');
    for (const uid of ['owner', 'reader']) {
        const grant = await fetch(`http://${endpoint}/v1/projects/${projectId}/databases/(default)/documents/entitlements/${uid}`, {
            method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: { proUntilMs: { integerValue: String(Date.now() + 60_000) } } })
        });
        assert.ok(grant.ok);
    }
    await denied(setDoc(doc(outsider, 'entitlements', 'outsider'), { proUntilMs: Date.now() + 60_000 }));
    await denied(getDoc(doc(reader, 'entitlements', 'owner')));
    const path = `posts/${fixture}`;
    const post = doc(owner, path);
    const shared = doc(reader, path);
    await setDoc(post, { authorId: 'owner', content: 'original', likes: 0, likedBy: [], comments: [] });
    await denied(setDoc(doc(reader, path + '-other'), { authorId: 'owner' }));
    await denied(updateDoc(shared, { content: 'changed' }));
    await denied(deleteDoc(shared));
    await updateDoc(shared, { likes: 1, likedBy: ['reader'] });
    await denied(updateDoc(shared, { likes: 2, likedBy: ['reader', 'owner'] }));
    await updateDoc(shared, { likes: 0, likedBy: [] });

    // Comments are documents of their own under the post.
    const comment = (authorId, authorType = 'human') => ({ authorId, authorName: authorId, authorType,
        content: 'text', timestamp: Date.now(), likes: 0, likedBy: [] });
    const first = doc(owner, path, 'comments', 'a');
    await setDoc(first, comment('owner'));
    await denied(setDoc(doc(reader, path, 'comments', 'forged'), comment('owner')));
    await denied(setDoc(doc(outsider, path, 'comments', 'agent'), comment('outsider', 'agent')));
    await setDoc(doc(reader, path, 'comments', 'agent'), comment('reader', 'agent'));
    const sharedFirst = doc(reader, path, 'comments', 'a');
    await updateDoc(sharedFirst, { likes: 1, likedBy: ['reader'] });
    await denied(updateDoc(sharedFirst, { content: 'changed' }));
    await denied(deleteDoc(sharedFirst));
    await deleteDoc(first);
    await deleteDoc(post);

    const freeBoard = `boards/${fixture}-free`;
    const freeOwner = { id: 'outsider', type: 'human' };
    const freeBot = { id: 'bot', type: 'bot' };
    await setDoc(doc(outsider, freeBoard), { ownerId: 'outsider', members: [freeOwner], memberIds: ['outsider'] });
    await denied(updateDoc(doc(outsider, freeBoard), { members: [freeOwner, freeBot], memberIds: ['outsider', 'bot'] }));
    await setDoc(doc(outsider, freeBoard, 'channels', 'general'), { name: 'general' });
    await setDoc(doc(outsider, freeBoard, 'channels', 'general', 'messages', 'human'), { authorId: 'outsider', postedBy: 'outsider' });
    // A bot slipped into botIds without Pro still cannot speak.
    await updateDoc(doc(outsider, freeBoard), { botIds: ['bot'] });
    await denied(setDoc(doc(outsider, freeBoard, 'channels', 'general', 'messages', 'bot'), { authorId: 'bot', authorType: 'agent', postedBy: 'outsider' }));
    await denied(setDoc(doc(outsider, freeBoard, 'schedules', 'daily'), {
        createdBy: 'outsider', text: 'report', time: '09:00', days: [1], channelId: 'general'
    }));
    await denied(setDoc(doc(outsider, freeBoard, 'tasks', 'task'), {
        startedBy: 'outsider', status: 'unconfirmed', channelId: 'general'
    }));
    await denied(setDoc(doc(outsider, 'posts', fixture + '-agent'), { authorId: 'outsider', authorType: 'agent' }));
    const board = `boards/${fixture}`;
    const members = [
        { id: 'owner', type: 'human' }, { id: 'reader', type: 'human' },
        { id: 'local-bot', type: 'bot' }, { id: 'older-bot', type: 'agent' }
    ];
    await setDoc(doc(owner, board), { ownerId: 'owner', members, memberIds: members.map(m => m.id), botIds: ['local-bot', 'older-bot'] });
    await setDoc(doc(owner, board, 'channels', 'general'), { name: 'general' });
    const send = (db, authorId, authorType, postedBy = 'reader') => setDoc(
        doc(db, board, 'channels', 'general', 'messages', randomUUID()),
        { authorId, authorType, postedBy }
    );
    await send(reader, 'reader', 'human');
    await send(reader, 'local-bot', 'agent');
    await send(reader, 'older-bot', 'agent');
    await denied(send(reader, 'owner', 'human'));
    await denied(send(reader, 'owner', 'agent'));
    await denied(send(outsider, 'local-bot', 'agent', 'outsider'));
    await denied(send(reader, 'local-bot', 'agent', 'owner'));
    const pathInBoard = (...parts) => doc(owner, board, ...parts);
    const channel = pathInBoard('channels', 'general');
    const other = pathInBoard('channels', 'other');
    await setDoc(other, { name: 'other' });
    const summary = pathInBoard('channels', 'general', 'memory', 'summary');
    const otherSummary = pathInBoard('channels', 'other', 'memory', 'summary');
    const note = pathInBoard('notes', 'target');
    const otherNote = pathInBoard('notes', 'other');
    const sharedNote = pathInBoard('notes', 'board');
    await setDoc(summary, { text: 'target' });
    await setDoc(otherSummary, { text: 'keep' });
    await setDoc(note, { text: 'target', channelId: 'general' });
    await setDoc(otherNote, { text: 'keep', channelId: 'other' });
    await setDoc(sharedNote, { text: 'keep' });
    // Added since December: schedules, reply drafts and the knowledge base.
    const schedule = pathInBoard('schedules', 'target');
    await setDoc(schedule, { createdBy: 'owner', text: 'report', time: '09:00', days: [1], channelId: 'general' });
    const draft = pathInBoard('channels', 'general', 'drafts', 'local-bot');
    await setDoc(draft, { postedBy: 'owner', text: 'writing' });
    const knowledge = pathInBoard('knowledge', 'file');
    await setDoc(knowledge, { addedBy: 'owner', title: 'file' });
    const decision = pathInBoard('decisions', 'abcdefghij_1');
    await setDoc(decision, { entry: 'abcdefghij', version: 1, decision: 'd', reason: '', hypothesis: '', method: '', withdrawn: false, source: null, by: 'owner', byName: 'o', at: serverTimestamp() });
    const table = pathInBoard('calcData', 'abcdefghij_h');
    await setDoc(table, { text: 'x', by: 'owner', at: serverTimestamp() });
    const calculation = pathInBoard('calculations', 'abcdefghij_1');
    await setDoc(calculation, { entry: 'abcdefghij', version: 1, title: 't', stated: '', formula: '1', note: '', dataId: 'h', dataName: '', result: 1, engine: 1, by: 'owner', byName: 'o', at: serverTimestamp(), checks: {} });
    const paper = pathInBoard('papers', 'one');
    await setDoc(paper, { title: 'p', authors: [], note: '', docId: '', readBy: [], addedBy: 'owner', addedByName: 'o', createdAt: 1 });
    // Still blind: the owner cannot read the other person's labels, yet has to erase them.
    const labelSet = pathInBoard('labelings', 'set');
    const texts = pathInBoard('labelings', 'set', 'content', 'items');
    const creation = writeBatch(owner);
    creation.set(labelSet, { title: 't', instructions: '', categories: ['a', 'b'], count: 1, raters: ['owner', 'reader'], raterNames: ['o', 'r'],
        done: [], createdBy: 'owner', createdByName: 'o', createdAt: serverTimestamp() });
    creation.set(texts, { items: ['x'] });
    await creation.commit();
    const blind = pathInBoard('labelings', 'set', 'labels', 'reader');
    await setDoc(doc(reader, blind.path), { labels: [1] });
    await denied(getDoc(blind));
    const analysis = pathInBoard('analyses', 'file');
    await setDoc(analysis, { docId: 'file', title: 'file', summary: 's', findings: [], createdBy: 'owner' });
    const chunk = pathInBoard('kbChunks', 'chunk');
    await setDoc(chunk, { addedBy: 'owner', docId: 'file', text: 'passage' });
    const pending = pathInBoard('tasks', 'pending');
    await setDoc(pending, { startedBy: 'owner', status: 'unconfirmed', channelId: 'general' });
    const task = pathInBoard('tasks', 'target');
    await setDoc(task, { startedBy: 'owner', status: 'running', channelId: 'general', updatedAt: Date.now() });
    // Its server died long ago: it must not hold the deletion up.
    const deadTask = pathInBoard('tasks', 'dead');
    await setDoc(deadTask, { startedBy: 'owner', status: 'running', channelId: 'general', updatedAt: Date.now() - 3_600_000 });
    const otherTask = pathInBoard('tasks', 'other');
    await setDoc(otherTask, { startedBy: 'owner', status: 'done', channelId: 'other' });
    const fileMessage = pathInBoard('channels', 'general', 'messages', 'file');
    const key = `board/${fixture}/attachment`;
    await setDoc(fileMessage, { authorId: 'owner', postedBy: 'owner', attachments: [{ key }] });
    const objects = new Set([key]);
    const removeFiles = async files => files.forEach(file => objects.delete(file.key));
    const orphan = `board/${fixture}/channels/general/unlinked`;
    const sibling = `board/${fixture}/channels/other/unlinked`;
    objects.add(orphan);
    objects.add(sibling);
    const sweep = async (boardId, channelId) => {
        const prefix = channelId ? `board/${boardId}/channels/${channelId}/` : `board/${boardId}/`;
        for (const object of objects) if (object.startsWith(prefix)) objects.delete(object);
    };
    await denied(purgeBoardData(reader, fixture, 'general', removeFiles, sweep));
    const firstAttempt = assert.rejects(purgeBoardData(owner, fixture, 'general', async files => {
        if (files.length) throw new Error('test storage unavailable');
    }, sweep), /test storage unavailable/);
    for (let attempt = 0; attempt < 100 && !(await getDoc(task)).data().cancelRequested; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal((await getDoc(task)).data().cancelRequested, true);
    await denied(updateDoc(pending, { status: 'running' }));
    assert.equal((await getDoc(fileMessage)).exists(), true);
    await updateDoc(task, { status: 'stopped' });
    await firstAttempt;
    assert.equal((await getDoc(channel)).data().deleting, true);
    assert.equal((await getDoc(fileMessage)).data().attachments[0].key, key);
    await denied(send(reader, 'reader', 'human'));
    await purgeBoardData(owner, fixture, 'general', removeFiles, sweep);
    assert.deepEqual([...objects], [sibling]);
    for (const ref of [channel, summary, note, task, deadTask, fileMessage, schedule, draft]) assert.equal((await getDoc(ref)).exists(), false);
    for (const ref of [other, otherSummary, otherNote, otherTask, sharedNote, knowledge, chunk]) assert.equal((await getDoc(ref)).exists(), true);

    // Exercise more than one deletion page on the whole-board path.
    const messages = Array.from({ length: 43 }, (_, i) => pathInBoard('channels', 'other', 'messages', String(i)));
    await Promise.all(messages.map(ref => setDoc(ref, { authorId: 'owner', postedBy: 'owner' })));
    await purgeBoardData(owner, fixture, undefined, removeFiles, sweep);
    assert.equal(objects.size, 0);
    // After deletion normal readers lose access. Check physical absence with
    // the local emulator's administrative identity, on this fixture only.
    for (const ref of [doc(owner, board), other, otherSummary, otherNote, otherTask, sharedNote, knowledge, analysis, paper, decision, table, calculation, labelSet, texts, blind, chunk, ...messages]) {
        const result = await fetch(`http://${endpoint}/v1/projects/${projectId}/databases/(default)/documents/${ref.path}`,
            { headers: { Authorization: 'Bearer owner' } });
        assert.equal(result.status, 404, ref.path);
    }
    console.log('Board and channel cleanup passed, including cancellation, storage failure and retry.');
    console.log('Firestore rules passed for posts, comments, reactions and board authors.');
} finally {
    await Promise.all(apps.map(deleteApp));
}
