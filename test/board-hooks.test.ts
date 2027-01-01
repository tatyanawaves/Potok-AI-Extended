// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useThoughtFeed } from '../hooks/useThoughtFeed';
import { useBoardMeetings } from '../hooks/useBoardMeetings';
import * as firebase from '../services/firebase';
import * as tasks from '../services/serverTasks';
import * as agents from '../services/boardAgent';
import * as orchestrator from '../services/orchestrator';
import { sendMessage } from '../services/boards';
import type { AISettings } from '../types';

vi.mock('../services/firebase', () => ({
    auth: { onAuthStateChanged: vi.fn() }, subscribeToGlobalThoughtFeed: vi.fn()
}));
vi.mock('../services/serverTasks', () => ({
    serverTasksAvailable: () => true, subscribeToTasks: vi.fn(), startServerTask: vi.fn(), cancelServerTask: vi.fn()
}));
vi.mock('../services/boardAgent', () => ({ runBotDiscussion: vi.fn() }));
vi.mock('../services/orchestrator', () => ({ runOrchestration: vi.fn() }));
vi.mock('../services/boards', () => ({ sendMessage: vi.fn() }));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.createElement('div'));
    vi.resetAllMocks();
    vi.mocked(tasks.subscribeToTasks).mockImplementation(() => vi.fn());
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

it('replaces the feed on account change, drops late snapshots and releases both listeners', () => {
    const end = vi.fn();
    const stopAuth = vi.fn();
    const stops: ReturnType<typeof vi.fn>[] = [];
    vi.mocked(firebase.auth.onAuthStateChanged).mockReturnValue(stopAuth);
    vi.mocked(firebase.subscribeToGlobalThoughtFeed).mockImplementation(() => {
        const stop = vi.fn(); stops.push(stop); return stop;
    });
    let feed: ReturnType<typeof useThoughtFeed>;
    function Feed() { feed = useThoughtFeed(end); return null; }
    act(() => root.render(createElement(StrictMode, {}, createElement(Feed))));
    const change = vi.mocked(firebase.auth.onAuthStateChanged).mock.lastCall![0] as (u: { uid: string } | null) => void;
    act(() => change({ uid: 'a' }));
    const first = vi.mocked(firebase.subscribeToGlobalThoughtFeed).mock.lastCall![0];
    act(() => first([{ content: 'one', likedBy: ['a'] }]));
    expect(feed!.thoughts[0].isLiked).toBe(true);
    act(() => change({ uid: 'b' }));
    const second = vi.mocked(firebase.subscribeToGlobalThoughtFeed).mock.lastCall![0];
    act(() => { second([{ content: 'two', likedBy: ['a'] }]); first([]); });
    expect(feed!.thoughts[0]).toMatchObject({ content: 'two', isLiked: false });
    expect(stops[0]).toHaveBeenCalledTimes(1);
    act(() => change(null));
    act(() => second([{ content: 'late' }]));
    expect(feed!.thoughts).toEqual([]);
    expect(stops[1]).toHaveBeenCalledTimes(1);
    expect(end).toHaveBeenCalledTimes(1);
    act(() => root.render(null));
    expect(stopAuth).toHaveBeenCalledTimes(2); // StrictMode's probe plus unmount.
});

let meetings: ReturnType<typeof useBoardMeetings>;
function Workspace({ board }: { board: string }) {
    meetings = useBoardMeetings('user', board, 'channel');
    return null;
}
function visit(board: string) {
    act(() => root.render(createElement(Workspace, { board })));
}
const meeting: Parameters<typeof meetings.startMeeting>[0] = {
    task: 'brief', brief: 'brief @Bot', channelName: 'general', bots: [],
    settings: { userType: 'human' } as AISettings, toolPolicy: 'ask',
    maxSteps: 3, rounds: 2, mode: 'round', onServer: false
};

it('restores server tasks on return and keeps late snapshots off the new board', async () => {
    const stop = vi.fn();
    vi.mocked(tasks.subscribeToTasks).mockReturnValue(stop);
    visit('a');
    const first = vi.mocked(tasks.subscribeToTasks).mock.lastCall![1];
    const task = { id: 'existing' } as tasks.ServerTask;
    act(() => first([task]));
    visit('b');
    act(() => first([task]));
    expect(meetings.serverTasks).toEqual([]);
    visit('a');
    act(() => vi.mocked(tasks.subscribeToTasks).mock.lastCall![1]([task]));
    expect(meetings.serverTasks).toEqual([task]);
    expect(stop).toHaveBeenCalledTimes(2);
    const accepted = vi.fn();
    await act(() => meetings.startMeeting({ ...meeting, mode: 'orchestrator', onServer: true }, accepted));
    expect(tasks.startServerTask).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(accepted).toHaveBeenCalledOnce();
});

it('keeps a local discussion in its channel and resolves a pending tool on stop', async () => {
    let approval: boolean | string | undefined;
    vi.mocked(agents.runBotDiscussion).mockImplementation(async options => {
        options.onTurn?.(1, 2, 'Bot');
        approval = await options.approveTool!('Bot', 'clock', {});
        expect(options.shouldStop!()).toBe(true);
    });
    visit('a');
    let finished!: Promise<void>;
    await act(async () => { finished = meetings.startMeeting(meeting, vi.fn()); });
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(meetings.pendingTool?.tool).toBe('clock');
    visit('b');
    expect(meetings.pendingTool).toBeNull();
    expect(meetings.discussionProgress).toBeNull();
    visit('a');
    expect(meetings.discussionProgress?.bot).toBe('Bot');
    await act(async () => { meetings.stopMeeting(); await finished; });
    expect(approval).toBe(false);
    expect(meetings.busy).toBe(false);
    await act(() => meetings.startMeeting({ ...meeting, mode: 'orchestrator' }, vi.fn()));
    expect(orchestrator.runOrchestration).toHaveBeenCalledOnce();
});

it('a remembered answer settles the same request from a parallel step, and no other', async () => {
    const answers: Record<string, boolean | string> = {};
    vi.mocked(agents.runBotDiscussion).mockImplementation(async options => {
        const ask = (id: string, tool: string, reason?: 'foreign') =>
            options.approveTool!('Bot', tool, {}, reason).then(ok => { answers[id] = ok; });
        await Promise.all([ask('first', 'clock'), ask('same', 'clock'), ask('foreign', 'clock', 'foreign'), ask('other', 'mail')]);
    });
    visit('a');
    let finished!: Promise<void>;
    await act(async () => { finished = meetings.startMeeting(meeting, vi.fn()); });
    await act(async () => meetings.answerToolApproval(true, true));
    expect(answers).toEqual({ first: true, same: true });
    expect(meetings.pendingTool?.foreign).toBe(true);
    await act(async () => { meetings.stopMeeting(); await finished; });
    expect(answers).toEqual({ first: true, same: true, foreign: false, other: false });
});

it('keeps the draft open after a failed server launch', async () => {
    visit('a');
    vi.mocked(tasks.startServerTask).mockRejectedValueOnce(Error('unconfirmed'));
    const accepted = vi.fn();
    await expect(meetings.startMeeting({ ...meeting, mode: 'orchestrator', onServer: true }, accepted))
        .rejects.toThrow('unconfirmed');
    expect(accepted).not.toHaveBeenCalled();
});

it('retains confirmed tasks across cache snapshots and retries until the server confirms an empty list', () => {
    visit('a');
    const [, receive, fail] = vi.mocked(tasks.subscribeToTasks).mock.lastCall!;
    const task = { id: 'last-known' } as tasks.ServerTask;
    act(() => receive([task]));
    act(() => receive([], true));
    expect(meetings.serverTasks).toEqual([task]);
    expect(meetings.tasksOffline).toBe(true);
    act(() => fail(false));
    act(() => meetings.retryTasks());
    expect(meetings.serverTasks).toEqual([task]);
    act(() => vi.mocked(tasks.subscribeToTasks).mock.lastCall![1]([]));
    expect(meetings.tasksOffline).toBe(false);
    expect(meetings.serverTasks).toEqual([]);
    act(() => { receive([task]); fail(false); });
    expect(meetings.tasksOffline).toBe(false);
    expect(meetings.serverTasks).toEqual([]);
});
