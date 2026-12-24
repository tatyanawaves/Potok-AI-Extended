import { purgeBoardData } from '../services/boardCleanup.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase/app';
import {
    connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, setDoc,
    setLogLevel, updateDoc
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

    const first = { id: 'a', authorId: 'owner', content: 'first', likes: 0, likedBy: [] };
    const second = { ...first, id: 'b', parentId: 'a', content: 'reply', authorId: 'reader' };
    await updateDoc(post, { comments: [first] });
    await updateDoc(shared, { comments: [first, second] });
    const liked = { ...first, likes: 1, likedBy: ['reader'] };
    await updateDoc(shared, { comments: [liked, second], commentIndex: 0 });
    await denied(updateDoc(shared, { comments: [second], commentIndex: 0 }));
    await denied(updateDoc(shared, { comments: [{ ...liked, content: 'changed' }, second], commentIndex: 0 }));
    await updateDoc(shared, { comments: [liked], commentIndex: 1 });
    assert.deepEqual((await getDoc(post)).data().comments, [liked]);
    await deleteDoc(post);

    const freeBoard = `boards/${fixture}-free`;
    const freeOwner = { id: 'outsider', type: 'human' };
    const freeBot = { id: 'bot', type: 'bot' };
    await setDoc(doc(outsider, freeBoard), { ownerId: 'outsider', members: [freeOwner], memberIds: ['outsider'] });
    await denied(updateDoc(doc(outsider, freeBoard), { members: [freeOwner, freeBot], memberIds: ['outsider', 'bot'] }));
    await setDoc(doc(outsider, freeBoard, 'channels', 'general'), { name: 'general' });
    await setDoc(doc(outsider, freeBoard, 'channels', 'general', 'messages', 'human'), { authorId: 'outsider' });
    await denied(setDoc(doc(outsider, freeBoard, 'tasks', 'task'), {
        startedBy: 'outsider', status: 'unconfirmed', channelId: 'general'
    }));
    await denied(setDoc(doc(outsider, 'posts', fixture + '-agent'), { authorId: 'outsider', authorType: 'agent' }));
    const board = `boards/${fixture}`;
    const members = [
        { id: 'owner', type: 'human' }, { id: 'reader', type: 'human' },
        { id: 'local-bot', type: 'bot' }, { id: 'older-bot', type: 'agent' }
    ];
    await setDoc(doc(owner, board), { ownerId: 'owner', members, memberIds: members.map(m => m.id) });
    await setDoc(doc(owner, board, 'channels', 'general'), { name: 'general' });
    const send = (db, authorId, authorType, index) => setDoc(
        doc(db, board, 'channels', 'general', 'messages', randomUUID()),
        { authorId, authorType, ...(index === undefined ? {} : { botIndex: index }) }
    );
    await send(reader, 'reader', 'human');
    await send(reader, 'local-bot', 'agent', 2);
    await send(reader, 'older-bot', 'agent', 3);
    await denied(send(reader, 'owner', 'human', 0));
    await denied(send(reader, 'owner', 'agent', 2));
    await denied(send(outsider, 'local-bot', 'agent', 2));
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
    const pending = pathInBoard('tasks', 'pending');
    await setDoc(pending, { startedBy: 'owner', status: 'unconfirmed', channelId: 'general' });
    const task = pathInBoard('tasks', 'target');
    await setDoc(task, { startedBy: 'owner', status: 'running', channelId: 'general' });
    const otherTask = pathInBoard('tasks', 'other');
    await setDoc(otherTask, { startedBy: 'owner', status: 'done', channelId: 'other' });
    const fileMessage = pathInBoard('channels', 'general', 'messages', 'file');
    const key = `board/${fixture}/attachment`;
    await setDoc(fileMessage, { authorId: 'owner', attachments: [{ key }] });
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
    for (const ref of [channel, summary, note, task, fileMessage]) assert.equal((await getDoc(ref)).exists(), false);
    for (const ref of [other, otherSummary, otherNote, otherTask, sharedNote]) assert.equal((await getDoc(ref)).exists(), true);

    // Exercise more than one deletion page on the whole-board path.
    const messages = Array.from({ length: 43 }, (_, i) => pathInBoard('channels', 'other', 'messages', String(i)));
    await Promise.all(messages.map(ref => setDoc(ref, { authorId: 'owner' })));
    await purgeBoardData(owner, fixture, undefined, removeFiles, sweep);
    assert.equal(objects.size, 0);
    // After deletion normal readers lose access. Check physical absence with
    // the local emulator's administrative identity, on this fixture only.
    for (const ref of [doc(owner, board), other, otherSummary, otherNote, otherTask, sharedNote, ...messages]) {
        const result = await fetch(`http://${endpoint}/v1/projects/${projectId}/databases/(default)/documents/${ref.path}`,
            { headers: { Authorization: 'Bearer owner' } });
        assert.equal(result.status, 404, ref.path);
    }
    console.log('Board and channel cleanup passed, including cancellation, storage failure and retry.');
    console.log('Firestore rules passed for posts, comments, reactions and board authors.');
} finally {
    await Promise.all(apps.map(deleteApp));
}
