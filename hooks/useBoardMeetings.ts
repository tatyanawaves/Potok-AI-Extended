import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { runBotDiscussion, type ToolApprover, type ToolPolicy } from '../services/boardAgent';
import { sendMessage } from '../services/boards';
import type { CodeCheck } from '../services/kaggleCheck';
import { runOrchestration, type OrchestrationProgress } from '../services/orchestrator';
import { cancelServerTask, serverTasksAvailable, startServerTask, subscribeToTasks, type ServerTask } from '../services/serverTasks';
import type { AISettings, BoardMember } from '../types';

interface Meeting {
    task: string;
    brief: string;
    channelName: string;
    bots: BoardMember[];
    settings: AISettings;
    toolPolicy: ToolPolicy;
    mode: 'orchestrator' | 'round';
    onServer: boolean;
    maxSteps: number;
    rounds: number;
    /** An answer the person asked to remember, so the tool is not asked about again. */
    decide?: (bot: string, tool: string, reason?: 'foreign') => boolean | undefined;
}

interface ToolRequest {
    bot: string;
    tool: string;
    args: Record<string, unknown>;
    /** The bot was set up by someone else; the dialog warns about it. */
    foreign: boolean;
    check?: CodeCheck;
    boardId: string;
    resolve: (answer: boolean) => void;
}

export function useBoardMeetings(uid: string | undefined, boardId: string | null, channelId: string | null) {
    const scope = JSON.stringify([uid, boardId, channelId]);
    const visible = useRef<string | null>(null);
    useLayoutEffect(() => {
        visible.current = scope;
        return () => { visible.current = null; };
    }, [scope]);

    const [attempt, setAttempt] = useState(0);
    const retryTasks = () => setAttempt(n => n + 1);
    const [snapshot, setSnapshot] = useState<{ uid: string; boardId: string; tasks: ServerTask[]; offline: boolean } | null>(null);
    useEffect(() => {
        if (!uid || !boardId || !serverTasksAvailable()) { setSnapshot(null); return; }
        let listening = true;
        const stop = subscribeToTasks(boardId, (tasks, cached = false) => {
            if (listening) setSnapshot(previous => ({
                uid, boardId, offline: cached,
                tasks: cached && previous?.uid === uid && previous.boardId === boardId && previous.tasks.length
                    ? previous.tasks : tasks
            }));
        }, revoked => {
            if (listening) setSnapshot(previous => ({
                uid, boardId, offline: true,
                tasks: !revoked && previous?.uid === uid && previous.boardId === boardId ? previous.tasks : []
            }));
        });
        window.addEventListener('online', retryTasks);
        return () => { listening = false; stop(); window.removeEventListener('online', retryTasks); };
    }, [uid, boardId, attempt]);
    const current = snapshot && snapshot.boardId === boardId && snapshot.uid === uid ? snapshot : null;

    const local = useRef<AbortController | null>(null);
    const [localScope, setLocalScope] = useState<string | null>(null);
    const [discussion, setDiscussion] = useState<{ turn: number; total: number; bot: string } | null>(null);
    const [orchestration, setOrchestration] = useState<OrchestrationProgress | null>(null);
    const [pendingTool, setPendingTool] = useState<ToolRequest | null>(null);
    const queue = useRef<ToolRequest[]>([]);

    function stopMeeting() {
        local.current?.abort();
        for (const request of queue.current.splice(0)) request.resolve(false);
        setPendingTool(null);
    }
    useEffect(() => () => {
        local.current?.abort();
        local.current = null;
        for (const request of queue.current.splice(0)) request.resolve(false);
    }, [uid]);

    /** `remembered`: the answer also settles the same request already waiting from a parallel step. */
    function answerToolApproval(answer: boolean, remembered = false) {
        const first = queue.current[0];
        if (!first || first !== pendingTool || localScope !== scope) return;
        queue.current.shift();
        first.resolve(answer);
        if (remembered) queue.current = queue.current.filter(next => {
            if (next.bot !== first.bot || next.tool !== first.tool || next.foreign !== first.foreign) return true;
            next.resolve(answer);
            return false;
        });
        setPendingTool(queue.current[0] ?? null);
    }

    async function startMeeting(meeting: Meeting, onStarted: () => void) {
        if (!uid || !boardId || !channelId || visible.current !== scope) return;
        const { task, brief, channelName, bots, settings, toolPolicy, maxSteps } = meeting;
        const common = { boardId, channelId, channelName, bots, task, settings, toolPolicy };
        const author = { id: uid, name: settings.agentName || 'User' };
        if (meeting.mode === 'orchestrator' && meeting.onServer) {
            try {
                await startServerTask({ ...common, maxSteps, brief, botIds: bots.map(bot => bot.id),
                    toolPolicy: toolPolicy === 'off' ? 'off' : 'auto' });
                if (visible.current === scope) onStarted();
            } catch (error) {
                if (visible.current === scope) throw error;
            }
            return;
        }

        if (local.current) return;
        const run = new AbortController();
        local.current = run;
        setLocalScope(scope);
        const approveTool: ToolApprover = (bot, tool, args, reason, check) => new Promise(resolve => {
            if (run.signal.aborted) { resolve(false); return; }
            const remembered = meeting.decide?.(bot, tool, reason);
            if (remembered !== undefined) { resolve(remembered); return; }
            queue.current.push({ bot, tool, args, foreign: reason === 'foreign', check, boardId, resolve });
            setPendingTool(queue.current[0]);
        });
        try {
            onStarted();
            await sendMessage({ boardId, channelId, authorId: uid, authorName: author.name,
                authorType: settings.userType === 'agent' ? 'agent' : 'human', content: brief });
            if (run.signal.aborted) return;
            const options = { ...common, approveTool, shouldStop: () => run.signal.aborted };
            if (meeting.mode === 'orchestrator') {
                await runOrchestration({ ...options, maxSteps, author, onProgress: setOrchestration });
            } else {
                await runBotDiscussion({ ...options, rounds: meeting.rounds,
                    onTurn: (turn, total, bot) => setDiscussion({ turn, total, bot }) });
            }
        } catch (error) {
            if (visible.current === scope) throw error;
        } finally {
            if (local.current === run) {
                stopMeeting();
                local.current = null;
                setLocalScope(null);
                setDiscussion(null);
                setOrchestration(null);
            }
        }
    }

    async function cancelTask(id: string) {
        if (!boardId) return;
        try { await cancelServerTask(boardId, id); }
        catch (error) { if (visible.current === scope) throw error; }
    }

    const here = localScope === scope;
    return {
        startMeeting, stopMeeting, cancelTask, answerToolApproval, busy: localScope !== null,
        discussionProgress: here ? discussion : null, orchestration: here ? orchestration : null,
        pendingTool: here ? pendingTool : null, serverTasks: current?.tasks ?? [],
        tasksOffline: current?.offline ?? false, retryTasks
    };
}
