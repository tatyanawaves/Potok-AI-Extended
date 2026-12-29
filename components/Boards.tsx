import { useMessageHistory } from '../hooks/useMessageHistory';
import type { HistoryListener } from '../services/messageHistory';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { useBoardMeetings } from '../hooks/useBoardMeetings';
import { useConfirm } from './Confirm';
import { useIsWide } from '../hooks/useIsWide';
import { subscribeToReadState, markRead, isBoardUnread, isChannelUnread, EMPTY_READ_STATE } from '../services/reads';
import { subscribeToSpend } from '../services/spend';
import { spendOn, formatTokens, estimateDiscussionRequests, formatCost } from '../services/usage';
import { SpendState } from '../types';
import { AISettings, Board, BoardChannel, BoardMember, BoardMessage, MessageAttachment } from '../types';
import FormulaButton from './FormulaButton';
import { uploadAttachment, deleteAttachments, attachmentsAvailable, formatSize, MAX_FILE_BYTES } from '../services/attachments';
import { ImageLightbox } from './Attachments';
import { translations } from '../translations';
import { auth, getClonableAgentProfiles, searchProfiles } from '../services/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import {
    createBoard, subscribeToMyBoards, deleteBoard,
    addMember, addBot, removeMember, syncBotIds,
    createChannel, subscribeToChannels, deleteChannel,
    subscribeToMessages, sendMessage, deleteMessage, parseMentions, isBot
} from '../services/boards';
import { messageAuthor } from '../services/mentions';
import { askForTaskNotifications } from '../hooks/useTaskNotifications';
import { canReplyOnServer, replyOnServer, subscribeToApprovals, answerApproval, subscribeToDrafts, signatureState, Draft } from '../services/serverReplies';
import { dailyLimitOf } from '../services/spendLimit';
import { rememberedDecision, canRemember, remember } from '../services/toolPermissions';
import {
    triggerAgentReplies, designBot, probeToolServer, toolServersOf,
    MAX_DISCUSSION_BOTS, MAX_DISCUSSION_ROUNDS, MAX_REQUESTS_PER_TURN, ToolPolicy
} from '../services/boardAgent';
import {
    estimateOrchestrationRequests, MAX_ORCHESTRATED_STEPS
} from '../services/orchestrator';
import { updateBot } from '../services/boards';
import { mentionableName, freeName } from '../services/mentions';
import { subscribeToBotLibrary, saveBotToLibrary, removeBotFromLibrary, SavedBot } from '../services/botLibrary';
import MemoryPanel from './MemoryPanel';
import ComputerPanel from './ComputerPanel';
import ModelPicker from './ModelPicker';
import MessageItem from './boards/MessageItem';
import MembersPanel from './boards/MembersPanel';
import { retentionNotice } from './boards/BoardData';
import PaperLibrary from './boards/PaperLibrary';
import { subscribeToKnowledge } from '../services/knowledge';
import type { KnowledgeDoc } from '../services/knowledgeCore';
import DecisionLog from './boards/DecisionLog';
import BlindLabeling from './boards/BlindLabeling';
import Calculations, { calculationsButton } from './boards/Calculations';
import KaggleRuns, { kaggleButton } from './boards/KaggleRuns';
import ToolApprovalDialog from './boards/ToolApprovalDialog';
import type { CodeCheck } from '../services/kaggleCheck';
import ThreadPanel from './boards/ThreadPanel';
import SchedulesPanel from './boards/SchedulesPanel';
import { mentionedPeople, notifyMentioned } from '../services/mentionNotifications';
import { useLocation } from 'react-router-dom';
import LiveReplies from './boards/LiveReplies';
import CodeSaveDialog from './CodeSaveDialog';
import ToolAdvisor from './ToolAdvisor';
import { Hint } from './Learning';
import { isGone } from '../services/taskWatch';
import { cloudBrowserUrl, connectedMcpUrl, startOAuthConnection, OAUTH_PRESETS, kaggleToolsUrl, sandboxUrl, cloudRunUrl } from '../services/connectors';
import { toFile, CodeFile } from '../services/codeSave';
import { parseTerminalCommand, runnableBlocks, RunRequest } from '../services/terminal';
import { runInSandbox } from '../services/sandboxRun';
import {
    serverTasksAvailable,
    isActive, isLocalUrl
} from '../services/serverTasks';
import {
    isPipedreamConfigured, listConnectedAccounts, toolServerUrlFor, ConnectedAccount
} from '../services/pipedream';
import ToolCatalog from './ToolCatalog';
import { say } from '../services/uiMessages';

/** Tool server URLs typed one per line (or separated by spaces or commas). */
const splitUrls = (text: string): string[] =>
    [...new Set(text.split(/[\s,]+/).map(u => u.trim()).filter(Boolean))];

const EMPTY_CHANNELS: BoardChannel[] = [];

interface BoardsProps {
    pro: boolean;
    onProRequired: () => void;
    settings: AISettings;
    onViewProfile: (name: string, id?: string) => void;
    /** Saves settings changed from here, such as a remembered tool answer. */
    onUpdateSettings?: (settings: AISettings) => void;
}

const Boards: React.FC<BoardsProps> = props => {
    const [uid, setUid] = useState(auth.currentUser?.uid);
    useEffect(() => onAuthStateChanged(auth, user => setUid(user?.uid)), []);
    return <BoardWorkspace key={uid ?? 'signed-out'} {...props} currentUid={uid} />;
};

const BoardWorkspace: React.FC<BoardsProps & { currentUid?: string }> = ({ settings, onViewProfile, currentUid, pro, onProRequired, onUpdateSettings }) => {
    const confirm = useConfirm();
    const t = translations[settings.language] as any;
    const isWide = useIsWide();
    const [boards, setBoards] = useState<Board[]>([]);
    const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
    const [channelList, setChannelList] = useState<{ boardId: string; rows: BoardChannel[] } | null>(null);
    const channels = channelList && channelList.boardId === activeBoardId ? channelList.rows : EMPTY_CHANNELS;
    const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    /** Files chosen but not yet sent, and the image opened for viewing. */
    const [pending, setPending] = useState<File[]>([]);
    const [uploading, setUploading] = useState(false);
    const [lightbox, setLightbox] = useState<{ url: string, name: string } | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [isAgentThinking, setIsAgentThinking] = useState(false);
    // The reply being written right now, shown until the finished message lands.
    const [liveReply, setLiveReply] = useState<{ bot: string, text: string } | null>(null);
    // The same for replies the server is writing, for every member of the board.
    const [drafts, setDrafts] = useState<Draft[]>([]);
    // Which bot messages the server signed (services/botSignature).
    const [signatures, setSignatures] = useState<Record<string, 'signed' | 'unsigned'>>({});
    /** A person's command is running in their sandbox. */
    const [isRunning, setIsRunning] = useState(false);
    // One side panel at a time: side by side they covered each other and the input.
    const [sidePanel, setSidePanel] = useState<'members' | 'memory' | 'computer' | 'thread' | 'schedules' | null>(null);
    // The thread open in the side panel (its root message's id), and its reply box.
    const [documents, setDocuments] = useState<KnowledgeDoc[] | null>(null);
    const [showPapers, setShowPapers] = useState<false | 'list' | 'review'>(false);
    /** The decision log, opened by its button or from a message. */
    const [showLabeling, setShowLabeling] = useState(false);
    const [showCalculations, setShowCalculations] = useState(false);
    const [showKaggle, setShowKaggle] = useState(false);
    const [decisions, setDecisions] = useState<{ from?: BoardMessage } | null>(null);
    const [openThreadId, setOpenThreadId] = useState<string | null>(null);
    const [threadDraft, setThreadDraft] = useState('');
    const openThread = (id: string) => { setOpenThreadId(id); setSidePanel('thread'); };
    const showMembers = sidePanel === 'members';
    const togglePanel = (panel: 'members' | 'memory' | 'computer' | 'schedules') => setSidePanel(current => current === panel ? null : panel);
    const [error, setError] = useState<string | null>(null);
    const [reads, setReads] = useState(EMPTY_READ_STATE);
    const [spend, setSpend] = useState<SpendState | null>(null);

    // People picker for "add a human": a board member is chosen from a list,
    // not typed. Typing an exact profile name meant a single misspelling read
    // as "no such person".
    const [peopleSearch, setPeopleSearch] = useState('');
    const [people, setPeople] = useState<Array<Record<string, any>>>([]);
    const [searchingPeople, setSearchingPeople] = useState(false);
    const peopleTimer = useRef<number | null>(null);

    // In-app dialogs. window.prompt/confirm are blocked in some browser
    // contexts, so every input goes through this modal instead.
    type ModalState =
        | { kind: 'createBoard' }
        | { kind: 'createChannel' }
        | { kind: 'addHuman' }
        | { kind: 'createBot' }
        | { kind: 'cloneAgent' }
        | { kind: 'library' }
        | { kind: 'discussion' }
        | { kind: 'editBot', botId: string, botName: string }
        | { kind: 'deleteBoard', boardId: string, boardName: string }
        | { kind: 'deleteChannel', channelId: string, channelName: string };

    const [modal, setModal] = useState<ModalState | null>(null);

    // Destructive dialogs share a look and skip the name input — grouped here
    // so a new one cannot be added to the list of names without inheriting the
    // red confirm button.
    const isDestructiveModal = (state: ModalState | null): boolean =>
        state?.kind === 'deleteBoard' || state?.kind === 'deleteChannel';

    const [modalInput, setModalInput] = useState('');
    const [botPrompt, setBotPrompt] = useState('');
    const [botToolUrl, setBotToolUrl] = useState('');
    /** Per-bot model; empty means the one in the user's settings. */
    const [botModel, setBotModel] = useState('');
    // "My bots": configurations kept for reuse in any board.
    const [savedBots, setSavedBots] = useState<SavedBot[]>([]);
    const [saveToLibrary, setSaveToLibrary] = useState(true);
    const [notice, setNotice] = useState<string | null>(null);
    /** Bots the advisor just created, to tick in the open meeting once they appear. */
    const [autoPick, setAutoPick] = useState<string[]>([]);
    const [pipedreamAccounts, setPipedreamAccounts] = useState<ConnectedAccount[]>([]);
    const [showCatalog, setShowCatalog] = useState(false);
    const [clonable, setClonable] = useState<Array<Record<string, any>>>([]);
    const [selectedClone, setSelectedClone] = useState<Record<string, any> | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    /** The dialog opened last: an action still running from an earlier one must not close it or write an error in it. */
    const dialog = useRef<symbol | null>(null);

    // Bot-to-bot discussion: who takes part, what for, and how long it runs.
    const [discussionBots, setDiscussionBots] = useState<string[]>([]);
    const [discussionRounds, setDiscussionRounds] = useState(2);
    const [toolPolicy, setToolPolicy] = useState<ToolPolicy>('ask');

    // Meetings: the orchestrator plans and checks the work; "round" is the
    // older fixed circle of turns.
    const [meetingMode, setMeetingMode] = useState<'orchestrator' | 'round'>('orchestrator');
    const [maxSteps, setMaxSteps] = useState(4);

    // Bot creation helpers: a persona written from a plain description, and a
    // check that the tool servers actually answer before the bot is saved.
    const [botDescription, setBotDescription] = useState('');
    const [designing, setDesigning] = useState(false);
    const [toolHint, setToolHint] = useState('');
    const [toolProbe, setToolProbe] = useState<{ state: 'idle' | 'loading' | 'ok' | 'error', text: string }>({ state: 'idle', text: '' });
    const showMemory = sidePanel === 'memory';
    const showComputer = sidePanel === 'computer';

    // Server tasks: meetings the worker runs, which outlive this tab.
    const [runOnServer, setRunOnServer] = useState(false);
    const [codeToSave, setCodeToSave] = useState<CodeFile[] | null>(null);
    const [advisorTask, setAdvisorTask] = useState<string | null>(null);

    /** Keeps the files in the board's storage, as a message in this channel. */
    const saveCodeToBoard = async (files: CodeFile[]) => {
        if (!activeBoard || !activeChannelId || !currentUid) throw new Error(say(settings.language).code.openChannel);
        const attachments = await Promise.all(files.map(f => uploadAttachment({ boardId: activeBoard.id!, channelId: activeChannelId }, toFile(f))));
        await sendMessage({
            channelId: activeChannelId,
            boardId: activeBoard.id!,
            authorId: currentUid,
            authorName: settings.agentName || 'User',
            authorType: settings.userType === 'agent' ? 'agent' : 'human',
            content: `💾 ${files.map(f => f.path).join(', ')}`,
            attachments
        });
    };
    const { serverTasks, tasksOffline, retryTasks, startMeeting, stopMeeting, cancelTask, busy: meetingBusy,
        pendingTool: meetingTool, answerToolApproval: answerMeetingTool, discussionProgress, orchestration
    } = useBoardMeetings(currentUid, activeBoardId, activeChannelId);

    /**
     * Pending tool approval. The promise is resolved by the dialog's buttons,
     * which suspends the bot's turn until the operator decides.
     */
    // A queue, not a single slot: steps of a meeting run in parallel, and two
    // bots may ask at the same moment — one request must not replace the other.
    const [toolQueue, setToolQueue] = useState<
        Array<{ bot: string, tool: string, args: Record<string, any>, foreign: boolean, check?: CodeCheck, boardId: string, resolve: (ok: boolean) => void, serverId?: string }>
    >([]);
    // A meeting running in this tab keeps its own queue, so stopping it can
    // answer everything it still waits for (hooks/useBoardMeetings).
    const pendingTool = meetingTool ?? toolQueue[0] ?? null;
    // Read when a request comes in, which may be long after this render.
    const settingsNow = useRef(settings);
    settingsNow.current = settings;
    const boardIdNow = useRef<string | null>(null);
    const [rememberAnswer, setRememberAnswer] = useState(false);
    useEffect(() => setRememberAnswer(false), [pendingTool]);

    /** What the person asked to remember for this tool here; undefined means ask. */
    const rememberedAnswer = (boardId: string, bot: string, tool: string, reason?: 'foreign'): boolean | undefined => {
        const decision = rememberedDecision(settingsNow.current.toolPermissions, boardId, bot, tool, reason === 'foreign');
        return decision ? decision === 'allow' : undefined;
    };

    const requestToolApproval = (bot: string, tool: string, args: Record<string, any>, reason?: 'foreign', check?: CodeCheck) => {
        const boardId = boardIdNow.current || '';
        const remembered = rememberedAnswer(boardId, bot, tool, reason);
        if (remembered !== undefined) return Promise.resolve(remembered);
        return new Promise<boolean>(resolve => setToolQueue(queue => [...queue, { bot, tool, args, foreign: reason === 'foreign', check, boardId, resolve }]));
    };

    const deleteBoardMessage = async (msg: BoardMessage) => {
        if (!activeBoardId || !(await confirm({ message: t.deleteMessageConfirm || 'Удалить сообщение?', confirmLabel: t.delete || 'Удалить', danger: true }))) return;
        // Keys live only on the message; delete the files before it is gone.
        await deleteAttachments(msg.attachments || []);
        await deleteMessage(activeBoardId, msg.channelId, msg.id!);
    };

    const answerToolApproval = (allowed: boolean) => {
        let remembered = false;
        if (pendingTool && rememberAnswer && onUpdateSettings) {
            const decision = allowed ? 'allow' : 'deny';
            if (canRemember(decision, pendingTool.foreign, pendingTool.tool)) {
                remembered = true;
                const boardName = boards.find(b => b.id === pendingTool.boardId)?.name || '';
                onUpdateSettings({
                    ...settingsNow.current,
                    toolPermissions: remember(settingsNow.current.toolPermissions, pendingTool.boardId, pendingTool.bot, pendingTool.tool, decision,
                        `${boardName} · ${pendingTool.bot} · ${pendingTool.tool}`)
                });
            }
        }
        if (meetingTool) { answerMeetingTool(allowed, remembered); return; }
        const first = toolQueue[0];
        if (!first) return;
        // A remembered answer also settles the same request already waiting.
        const settled = toolQueue.filter(item => item === first || (remembered && item.boardId === first.boardId
            && item.bot === first.bot && item.tool === first.tool && item.foreign === first.foreign));
        settled.forEach(item => item.resolve(allowed));
        setToolQueue(queue => queue.filter(item => !settled.includes(item)));
    };

    useEffect(() => {
        if (!activeBoardId || !activeChannelId) { setDrafts([]); return; }
        return subscribeToDrafts(activeBoardId, activeChannelId, setDrafts);
    }, [activeBoardId, activeChannelId]);

    // Tool requests from bots the server runs for this person, on this board.
    useEffect(() => {
        if (!activeBoardId) return;
        const boardId = activeBoardId;
        return subscribeToApprovals(boardId, requests => {
            setToolQueue(queue => {
                const open = new Set(requests.map(r => r.id));
                // Requests the server gave up on (timed out) leave the queue.
                const kept = queue.filter(item => !item.serverId || open.has(item.serverId));
                const known = new Set(kept.map(item => item.serverId));
                const added = requests.filter(r => !known.has(r.id)).filter(r => {
                    // Answered at once when the person said "remember" before.
                    const remembered = rememberedDecision(settingsNow.current.toolPermissions, boardId, r.bot, r.tool, r.foreign);
                    if (!remembered) return true;
                    answerApproval(boardId, r.id, remembered === 'allow').catch(e => setError(String(e)));
                    return false;
                }).map(r => ({
                    bot: r.bot, tool: r.tool, args: r.args, foreign: r.foreign, check: r.check, serverId: r.id, boardId,
                    resolve: (ok: boolean) => { answerApproval(boardId, r.id, ok).catch(e => setError(String(e))); }
                }));
                return [...kept, ...added];
            });
        });
    }, [activeBoardId]);

    const modalInputRef = useRef<HTMLInputElement>(null);

    const openModal = (state: ModalState) => {
        if (!pro && ['createBot', 'cloneAgent', 'library', 'discussion', 'editBot'].includes(state?.kind || '')) {
            onProRequired();
            return;
        }
        dialog.current = Symbol();
        setIsSubmitting(false);
        setModalInput('');
        setPeopleSearch('');
        setPeople([]);
        setBotPrompt('');
        setBotToolUrl('');
        setBotModel('');
        setSelectedClone(null);
        setError(null);
        setBotDescription('');
        setToolHint('');
        setToolProbe({ state: 'idle', text: '' });
        setModal(state);

        if (state.kind === 'editBot') {
            const bot = activeBoard?.members.find(m => m.id === state.botId);
            setBotPrompt(bot?.systemPrompt || '');
            setBotToolUrl(bot ? toolServersOf(bot).join('\n') : '');
            setBotModel(bot?.model || '');
            setModalInput(state.botName);
        }

        if (state.kind === 'discussion') {
            // Preselect the bots on the board, capped at what one run allows.
            setDiscussionBots(
                (activeBoard?.members.filter(isBot) || [])
                    .slice(0, MAX_DISCUSSION_BOTS)
                    .map(b => b.id)
            );
        }

        if ((state.kind === 'createBot' || state.kind === 'editBot') && isPipedreamConfigured()) {
            listConnectedAccounts()
                .then(setPipedreamAccounts)
                .catch(() => setPipedreamAccounts([]));
        }

        if (state.kind === 'cloneAgent') {
            getClonableAgentProfiles()
                .then(setClonable)
                .catch(e => setError(e instanceof Error ? e.message : String(e)));
        }
    };

    const closeModal = () => {
        setModal(null);
        setIsSubmitting(false);
        setModalInput('');
        setBotPrompt('');
        setBotToolUrl('');
        setSelectedClone(null);
    };

    boardIdNow.current = activeBoardId;

    const activeBoard = useMemo(
        () => boards.find(b => b.id === activeBoardId) || null,
        [boards, activeBoardId]
    );
    const activeChannel = useMemo(
        () => channels.find(c => c.id === activeChannelId) || null,
        [channels, activeChannelId]
    );

    const channelId = activeChannel?.id;
    const listen = React.useCallback((next: HistoryListener<BoardMessage>, fail: () => void) =>
        activeBoardId && channelId ? subscribeToMessages(activeBoardId, channelId, next, fail) : () => {},
        [activeBoardId, channelId]);
    const history = useMessageHistory(listen);
    const messages = history.rows;

    /** Replies per thread root, among the loaded messages. */
    const replyCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const m of messages) if (m.threadId) counts[m.threadId] = (counts[m.threadId] || 0) + 1;
        return counts;
    }, [messages]);

    const renderMessage = (msg: BoardMessage, below?: React.ReactNode) => activeBoard ? (
        <MessageItem
            msg={msg}
            author={messageAuthor(msg, activeBoard.members, settings.language)}
            signature={signatures[msg.id!]}
            place={`#${activeChannel?.name || ''} · ${activeBoard.name}`}
            canDelete={msg.authorId === currentUid}
            isRunning={isRunning}
            language={settings.language}
            documents={documents}
            userName={settings.agentName}
            t={t}
            onViewProfile={onViewProfile}
            onSaveCode={setCodeToSave}
            onRunCode={runMessageCode}
            onDelete={deleteBoardMessage}
            onDecision={from => setDecisions({ from })}
            onOpenImage={(url, name) => setLightbox({ url, name })}
        >
            {below}
        </MessageItem>
    ) : null;

    // Without a list nothing is marked: a failed read must not call good citations wrong.
    useEffect(() => {
        setDocuments(null);
        if (activeBoardId) return subscribeToKnowledge(activeBoardId, setDocuments, () => setDocuments(null));
    }, [activeBoardId]);

    // A link from a mention notice: /boards?board=…&channel=…&thread=…
    const location = useLocation();
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const board = params.get('board');
        if (!board) return;
        setActiveBoardId(board);
        const channel = params.get('channel');
        if (channel) setActiveChannelId(channel);
        const thread = params.get('thread');
        if (thread) openThread(thread);
        const open = params.get('open');
        if (open === 'labeling') setShowLabeling(true);
        // An open library stays as it is: a review being filled in must not be lost.
        if (open === 'review') setShowPapers(now => now || 'review');
        // The key too: the same notice can be followed twice.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.search, location.key]);

    useEffect(() => {
        const botIds = new Set((activeBoard?.botIds || []) as string[]);
        let cancelled = false;
        Promise.all(messages.filter(m => m.id && !(m.id in signatures)).map(async m => [m.id!, await signatureState(m, botIds)] as const))
            .then(results => {
                if (cancelled) return;
                const found = results.filter(([, state]) => state) as Array<[string, 'signed' | 'unsigned']>;
                if (found.length) setSignatures(previous => ({ ...previous, ...Object.fromEntries(found) }));
            });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages, activeBoard?.botIds]);


    // --- Subscriptions ---

    useEffect(() => {
        if (!currentUid) return;
        return subscribeToMyBoards(currentUid, setBoards);
    }, [currentUid]);

    // An owner's boards whose botIds lag the roster are fixed on sight, or no
    // member could post their bots' replies. Writes nothing once they match.
    useEffect(() => {
        if (!currentUid) return;
        boards.forEach(board => syncBotIds(board, currentUid)
            .catch(error => console.error('[Boards] Could not sync bot ids:', error)));
    }, [boards, currentUid]);

    useEffect(() => {
        setChannelList(null);
        if (!activeBoardId) return;
        let active = true;
        const stop = subscribeToChannels(activeBoardId, rows => {
            if (active) setChannelList({ boardId: activeBoardId, rows });
        });
        return () => { active = false; stop(); };
    }, [activeBoardId]);

    // Select the first board / channel once they load.
    // Picking the first board for the user only helps when the list stays
    // visible beside it. On one column it would undo every tap on "back".
    useEffect(() => {
        if (isWide && !activeBoardId && boards.length > 0) setActiveBoardId(boards[0].id!);
    }, [boards, activeBoardId, isWide]);

    useEffect(() => {
        if (!currentUid) return;
        return subscribeToReadState(currentUid, setReads);
    }, [currentUid]);

    useEffect(() => {
        if (!currentUid) return;
        return subscribeToSpend(currentUid, setSpend);
    }, [currentUid]);

    useEffect(() => {
        if (!currentUid) return;
        return subscribeToBotLibrary(currentUid, setSavedBots);
    }, [currentUid]);

    useEffect(() => {
        if (!notice) return;
        const timer = window.setTimeout(() => setNotice(null), 3500);
        return () => window.clearTimeout(timer);
    }, [notice]);

    // A bot created from the advisor during a meeting's setup joins the
    // meeting: otherwise it sat unticked and the run went on without it.
    useEffect(() => {
        if (autoPick.length === 0 || !activeBoard) return;
        const arrived = activeBoard.members.filter(m => isBot(m) && autoPick.includes(m.name));
        if (arrived.length === 0) return;
        if (modal?.kind === 'discussion') {
            setDiscussionBots(prev => [...prev, ...arrived.map(b => b.id).filter(id => !prev.includes(id))].slice(0, MAX_DISCUSSION_BOTS));
        }
        setAutoPick(prev => prev.filter(name => !arrived.some(b => b.name === name)));
    }, [activeBoard, autoPick, modal]);

    // Debounced so typing does not fire a query per keystroke. An empty term
    // lists everyone, which is what makes the picker usable before you type.
    useEffect(() => {
        if (modal?.kind !== 'addHuman') return;

        const request = new AbortController();
        if (peopleTimer.current) window.clearTimeout(peopleTimer.current);
        setSearchingPeople(true);

        peopleTimer.current = window.setTimeout(async () => {
            try {
                const profiles = await searchProfiles(peopleSearch, currentUid, request.signal);
                if (!request.signal.aborted) setPeople(profiles);
            } catch (e) {
                if (!request.signal.aborted) setError(e instanceof Error ? e.message : String(e));
            } finally {
                if (!request.signal.aborted) setSearchingPeople(false);
            }
        }, 250);

        return () => {
            request.abort();
            if (peopleTimer.current) window.clearTimeout(peopleTimer.current);
        };
    }, [modal, peopleSearch, currentUid]);

    // While a channel is open its messages count as seen, including ones that
    // arrive as you watch — a bot answering in front of you is not unread.
    useEffect(() => {
        if (!currentUid || !activeBoardId || !activeChannel?.id) return;
        markRead(currentUid, { channelId: activeChannel.id, boardId: activeBoardId }).catch(() => { });
    }, [currentUid, activeBoardId, activeChannel?.id, messages.at(-1)?.id]);

    useEffect(() => {
        if (channels.length === 0) {
            setActiveChannelId(null);
        } else if (activeChannelId && !channels.some(c => c.id === activeChannelId)) {
            // The open channel is gone (deleted): move to a surviving one.
            setActiveChannelId(channels[0].id!);
        } else if (isWide && !activeChannelId) {
            setActiveChannelId(channels[0].id!);
        }
    }, [channels, activeChannelId, isWide]);

    // --- Actions ---

    const handleCreateBoard = async (name: string) => {
        if (!name.trim() || !currentUid) return;

        const created = await createBoard(name.trim(), '', { id: currentUid, name: settings.agentName || 'User' });
        setActiveBoardId(created.id);
    };

    const handleDeleteBoard = async (boardId: string) => {
        await deleteBoard(boardId);
        if (activeBoardId === boardId) setActiveBoardId(null);
    };

    const handleDeleteChannel = async (channelId: string) => {
        if (!activeBoardId) return;

        // Selection is not touched here: the effect watching `channels` moves
        // off a channel that no longer exists, so it stays the single owner of
        // which channel is open.
        await deleteChannel(activeBoardId, channelId);
    };

    const handleCreateChannel = async (name: string) => {
        if (!name.trim() || !activeBoardId) return;
        await createChannel(activeBoardId, name.trim(), '');
    };

    /**
     * Adds a chosen profile to the board.
     *
     * Identity comes from the picked uid, never from the typed text: two people
     * may share a display name, and the one you clicked is the one who joins.
     */
    const handleAddPerson = async (profile: Record<string, any>) => {
        if (!activeBoardId) return;

        if (activeBoard?.memberIds.includes(profile.uid)) {
            throw new Error(t.alreadyMember || 'Уже участник доски');
        }

        await addMember(activeBoardId, {
            id: profile.uid,
            name: profile.agentName,
            type: 'human'
        });
    };

    const nameIsTaken = (name: string): boolean =>
        Boolean(activeBoard?.members.some(m => m.name.toLowerCase() === name.trim().toLowerCase()));

    /** A bot name that works as an @mention; see mentionableName. */
    const botNameOf = (typed: string): string => {
        const name = mentionableName(typed);
        if (!name) throw new Error(t.badBotName || 'Имя бота: буквы, цифры, «_» или «-» — по нему бота зовут через @');
        return name;
    };

    const handleCreateBot = async (typedName: string, systemPrompt: string) => {
        if (!pro) { onProRequired(); return; }
        if (!activeBoardId || !currentUid) return;
        const name = botNameOf(typedName);

        if (nameIsTaken(name)) {
            throw new Error(t.nameTaken || 'Участник с таким именем уже есть — упоминания станут неоднозначными');
        }

        const bot = {
            name,
            systemPrompt,
            model: botModel.trim() || undefined,
            ownerId: currentUid,
            toolServerUrls: splitUrls(botToolUrl)
        };
        await addBot(activeBoardId, bot);

        if (saveToLibrary) {
            await saveBotToLibrary(currentUid, { ...bot, id: '', type: 'bot', role: 'member', addedAt: Date.now() })
                .catch(e => console.warn('[Bots] Not saved to the library:', e));
        }
    };

    /** Adds a bot from "My bots" to this board, renamed if the name is taken here. */
    const handleAddSavedBot = async (saved: SavedBot) => {
        if (!pro) { onProRequired(); return; }
        if (!activeBoardId || !activeBoard || !currentUid) return;
        const name = freeName(saved.name, activeBoard.members.map(m => m.name));
        await addBot(activeBoardId, {
            name,
            systemPrompt: saved.systemPrompt,
            model: saved.model,
            ownerId: currentUid,
            toolServerUrls: saved.toolServerUrls
        });
        setNotice(`${t.botAdded || 'Бот добавлен'}: @${name}`);
    };

    const handleSaveBot = async (member: BoardMember) => {
        if (!currentUid) return;
        await saveBotToLibrary(currentUid, member);
        setNotice(`${t.botSaved || 'Сохранён в «Мои боты»'}: ${member.name}`);
    };

    const handleCloneAgent = async (profile: Record<string, any>, typedName: string) => {
        if (!pro) { onProRequired(); return; }
        if (!activeBoardId || !currentUid) return;
        const name = botNameOf(typedName);

        if (nameIsTaken(name)) {
            throw new Error(t.nameTaken || 'Участник с таким именем уже есть — упоминания станут неоднозначными');
        }

        await addBot(activeBoardId, {
            name,
            systemPrompt: profile.agentPrompt || profile.agentRole || '',
            ownerId: currentUid,
            sourceAgentId: profile.uid,
            sourceAgentName: profile.agentName
        });
    };

    /**
     * Posts the brief, then lets the chosen bots take a fixed number of turns.
     * Every turn is one API call on this user's key, so the cost is exactly
     * bots × rounds and is shown before the run starts.
     */
    const handleStartDiscussion = async (task: string) => {
        if (!pro) { onProRequired(); return; }
        if (!activeBoard || !activeChannel || !activeChannelId || !currentUid) return;

        const bots = activeBoard.members.filter(m => discussionBots.includes(m.id));
        if (bots.length === 0) throw new Error(t.pickBots || 'Выберите хотя бы одного бота');
        if (!task.trim()) throw new Error(t.taskRequired || 'Опишите задачу');

        if (meetingMode === 'orchestrator' && runOnServer) askForTaskNotifications();
        const brief = `${t.discussionBrief || 'Обсуждение'}: ${task.trim()}\n${bots.map(b => `@${b.name}`).join(' ')}`;
        await startMeeting({
            task: task.trim(), brief, channelName: activeChannel.name, bots, settings, toolPolicy,
            maxSteps, rounds: discussionRounds, mode: meetingMode, onServer: runOnServer,
            // Bound to this board: the meeting goes on while another one is open.
            decide: (bot, tool, reason) => rememberedAnswer(activeBoard.id!, bot, tool, reason)
        }, closeModal);
    };

    /** Writes a persona from the description in the create-bot dialog. */
    const handleDesignBot = async () => {
        if (!pro) { onProRequired(); return; }
        if (!botDescription.trim() || designing) return;
        setDesigning(true);
        setError(null);
        try {
            const design = await designBot(botDescription, settings);
            if (!modalInput.trim()) setModalInput(design.name);
            setBotPrompt(design.systemPrompt);
            setToolHint(design.toolHint && !/^none$/i.test(design.toolHint) ? design.toolHint : '');
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setDesigning(false);
        }
    };

    /** Connects to each tool server and lists what it offers. */
    const handleProbeTools = async () => {
        const urls = splitUrls(botToolUrl);
        if (urls.length === 0) return;
        setToolProbe({ state: 'loading', text: '' });
        const lines: string[] = [];
        let failed = false;
        for (const url of urls) {
            try {
                const tools = await probeToolServer(url);
                lines.push(`${new URL(url).host}: ${tools.length} — ${tools.slice(0, 8).map(t => t.name).join(', ')}${tools.length > 8 ? '…' : ''}`);
            } catch (e) {
                failed = true;
                lines.push(`${url}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        setToolProbe({ state: failed ? 'error' : 'ok', text: lines.join('\n') });
    };

    /** Runs the action behind the currently open modal. */
    const handleModalSubmit = async () => {
        if (!modal || isSubmitting) return;
        const opened = dialog.current;
        const isLatest = () => dialog.current === opened;

        setIsSubmitting(true);
        setError(null);

        try {
            if (modal.kind === 'createBoard') {
                await handleCreateBoard(modalInput);
            } else if (modal.kind === 'createChannel') {
                await handleCreateChannel(modalInput);
            } else if (modal.kind === 'addHuman') {
                throw new Error(t.pickPerson || 'Выберите человека из списка');
            } else if (modal.kind === 'library') {
                closeModal();
                return;
            } else if (modal.kind === 'createBot') {
                await handleCreateBot(modalInput, botPrompt);
            } else if (modal.kind === 'cloneAgent') {
                if (!selectedClone) throw new Error(t.pickAgent || 'Выберите персону');
                await handleCloneAgent(selectedClone, modalInput || selectedClone.agentName);
            } else if (modal.kind === 'editBot') {
                if (!activeBoardId) return;
                await updateBot(activeBoardId, modal.botId, {
                    name: botNameOf(modalInput),
                    systemPrompt: botPrompt.trim(),
                    model: botModel,
                    toolServerUrls: splitUrls(botToolUrl)
                });
            } else if (modal.kind === 'discussion') {
                // Closes the modal itself: the run continues after it is gone.
                await handleStartDiscussion(botPrompt);
                return;
            } else if (modal.kind === 'deleteBoard') {
                await handleDeleteBoard(modal.boardId);
            } else if (modal.kind === 'deleteChannel') {
                await handleDeleteChannel(modal.channelId);
            }
            if (isLatest()) closeModal();
        } catch (e) {
            if (isLatest()) setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (isLatest()) setIsSubmitting(false);
        }
    };

    const handlePickFiles = (list: FileList | null) => {
        if (!list) return;

        const chosen = Array.from(list);
        const tooBig = chosen.find(f => f.size > MAX_FILE_BYTES);

        if (tooBig) {
            setError(`${tooBig.name}: ${t.fileTooBig || 'файл больше'} ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB`);
            return;
        }

        setError(null);
        setPending(prev => [...prev, ...chosen]);
    };

    const composerScope = useRef<symbol | null>(null);
    useLayoutEffect(() => {
        composerScope.current = Symbol();
        setIsAgentThinking(false);
        setUploading(false);
        setLiveReply(null);
        return () => { composerScope.current = null; };
    }, [activeBoardId, activeChannelId]);

    /** Sends the channel's draft, or with `threadId` the reply box of that thread. */
    const handleSend = async (threadId?: string) => {
        const content = (threadId ? threadDraft : draft).trim();
        const files = threadId ? [] : pending;

        if ((!content && files.length === 0) || !activeChannelId || !currentUid || !activeChannel || !activeBoard) return;

        const scope = composerScope.current;
        const isCurrent = () => scope !== null && composerScope.current === scope;
        // What was typed goes back into its box if sending fails.
        const restore = () => {
            if (threadId) setThreadDraft(content);
            else { setDraft(content); setPending(files); }
        };
        if (threadId) setThreadDraft('');
        else { setDraft(''); setPending([]); }
        setError(null);

        // /sh, /py, /js: run in this user's sandbox and post what it printed.
        // Not with files attached: then it is an ordinary message.
        const command = files.length ? null : parseTerminalCommand(content);
        if (command) {
            if (!command.input) {
                setError(t.terminalUsage || 'Напишите команду после /sh, код после /py или /js');
                restore();
                return;
            }
            await runAndPost([command], content, threadId);
            return;
        }

        try {
            // parseMentions rather than a hand-rolled regex: \b is an ASCII
            // word boundary, so `@Маркетолог ` never matched and the bot was
            // silently skipped. This also keeps the check identical to the one
            // triggerAgentReplies runs on the stored mentions.
            const mentionedNames = parseMentions(content);
            const mentionsBot = activeBoard.members.some(m =>
                isBot(m) &&
                m.id !== currentUid &&
                mentionedNames.some(name => name.toLowerCase() === m.name.toLowerCase())
            );

            // Uploaded before the message is written, so a message never
            // references a file that failed to store.
            let attachments: MessageAttachment[] = [];

            if (files.length) {
                setUploading(true);
                attachments = await Promise.all(
                    files.map(file => uploadAttachment({ boardId: activeBoard.id!, channelId: activeChannelId }, file))
                );
                if (isCurrent()) setUploading(false);
            }

            if (auth.currentUser?.uid !== currentUid) return;
            if (!threadId && isCurrent()) history.follow();
            const sent = await sendMessage({
                channelId: activeChannelId,
                boardId: activeBoard.id!,
                authorId: currentUid,
                authorName: settings.agentName || 'User',
                authorType: settings.userType === 'agent' ? 'agent' : 'human',
                content,
                ...(attachments.length ? { attachments } : {}),
                ...(threadId ? { threadId } : {})
            });

            // People mentioned by name hear about it, wherever they are in the app.
            const people = mentionedPeople(mentionedNames, activeBoard.members, currentUid);
            if (people.length) {
                notifyMentioned({
                    people,
                    from: { id: currentUid, name: settings.agentName || 'User' },
                    board: { id: activeBoard.id!, name: activeBoard.name },
                    channel: { id: activeChannelId, name: activeChannel.name },
                    threadId: threadId || sent?.id,
                    text: content
                });
            }

            if (!mentionsBot || auth.currentUser?.uid !== currentUid) return;

            if (!pro) { if (isCurrent()) onProRequired(); return; }

            // Replies are generated on this user's key: mentioning a bot is
            // what costs tokens, so the mentioner pays for it. The server
            // writes and signs them when it can; tools on this machine keep
            // a bot in the browser.
            if (isCurrent()) setIsAgentThinking(true);
            const mentioned = activeBoard.members.filter(m => isBot(m)
                && mentionedNames.some(name => name.toLowerCase() === m.name.toLowerCase()));
            try {
                if (canReplyOnServer(mentioned)) {
                    await replyOnServer({
                        boardId: activeBoard.id!,
                        channelId: activeChannelId,
                        channelName: activeChannel.name,
                        mentions: mentionedNames,
                        settings,
                        threadId
                    });
                    return;
                }
                // Tools run freely, but anything that deletes or is marked
                // unsafe waits for a yes in the approval dialog.
                await triggerAgentReplies(
                    mentionedNames,
                    currentUid,
                    activeChannelId,
                    activeBoard.id!,
                    activeChannel.name,
                    activeBoard.members,
                    settings,
                    'auto',
                    requestToolApproval,
                    (bot, text) => { if (isCurrent()) setLiveReply({ bot, text }); },
                    threadId
                );
            } finally {
                if (isCurrent()) { setLiveReply(null); setIsAgentThinking(false); }
            }
        } catch (e) {
            if (!isCurrent()) return;
            setError(e instanceof Error ? e.message : String(e));
            restore();
        } finally {
            if (isCurrent()) setUploading(false);
        }
    };

    /**
     * Runs code in this user's cloud sandbox and posts the result under their
     * name, so the channel — bots included — sees what ran and what it printed.
     */
    const runAndPost = async (requests: RunRequest[], content: string, threadId?: string) => {
        if (!activeChannelId || !currentUid || !activeBoard) return;

        setIsRunning(true);
        setError(null);
        try {
            const { entries } = await runInSandbox(requests, activeBoard.id!);
            await sendMessage({
                channelId: activeChannelId,
                boardId: activeBoard.id!,
                authorId: currentUid,
                authorName: settings.agentName || 'User',
                authorType: settings.userType === 'agent' ? 'agent' : 'human',
                content,
                terminal: entries,
                ...(threadId ? { threadId } : {})
            });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            if (content.startsWith('/')) setDraft(content);
        } finally {
            setIsRunning(false);
        }
    };

    /** ▶ on a message: its code blocks, in order, in one sandbox. */
    const runMessageCode = async (msg: BoardMessage) => {
        const blocks = runnableBlocks(msg.content);
        if (!blocks.length || isRunning) return;
        // Someone else's code runs under this user's key: say what will run.
        const what = blocks.map(b => b.kind === 'shell' ? 'bash' : b.kind).join(', ');
        if (!(await confirm({ message: `${t.runCodeConfirm || 'Запустить в вашей облачной песочнице'}: ${what}?`, confirmLabel: '▶' }))) return;
        runAndPost(blocks, `▶ ${t.ranCodeFrom || 'код из сообщения'} ${msg.authorName}`);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    // --- Render ---

    if (!currentUid) {
        return (
            <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">
                {t.loginRequired || 'Войдите, чтобы использовать доски'}
            </div>
        );
    }

    return (
        // Absolute rather than h-full: the routed <main> is a flex child whose
        // height is content-driven, so a percentage height would collapse.
        //
        // Three fixed columns need about 700px before the messages themselves
        // get any room, so on a narrow screen they become one column at a
        // time: boards, then channels, then the conversation. Which one shows
        // follows the selection that already exists, so there is no second
        // idea of "where you are" to keep in sync.
        <div className="absolute inset-0 flex bg-slate-950">

            {/* Board list */}
            <aside className={`${activeBoardId ? 'hidden md:flex' : 'flex'} w-full md:w-56 shrink-0 border-r border-slate-800 bg-slate-900/40 flex-col`}>
                <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-cyan-500 font-bold">
                        {t.boards || 'Доски'} <Hint id="boards" />
                    </span>
                    <button
                        onClick={() => openModal({ kind: 'createBoard' })}
                        className="text-slate-500 hover:text-cyan-400 transition-colors"
                        title={t.createBoard || 'Создать доску'}
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-1">
                    {boards.length === 0 ? (
                        <p className="text-center text-slate-600 text-xs p-6 leading-relaxed">
                            {t.noBoards || 'Пока нет досок. Создайте первую.'}
                        </p>
                    ) : boards.map(board => (
                        <div
                            key={board.id}
                            onClick={() => setActiveBoardId(board.id!)}
                            className={`group px-3 py-2 rounded-lg cursor-pointer border transition-all ${activeBoardId === board.id
                                ? 'bg-cyan-950/30 border-cyan-500/30 text-cyan-300'
                                : 'border-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                                }`}
                        >
                            <div className="flex items-center justify-between">
                                <span className={`text-sm truncate ${isBoardUnread(board, reads, currentUid || '') ? 'font-bold text-white' : 'font-medium'}`}>
                                    {isBoardUnread(board, reads, currentUid || '') && (
                                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 mr-1.5 align-middle" />
                                    )}
                                    {board.name}{board.deleting && ` · ${t.cleanupPending}`}
                                </span>
                                {board.ownerId === currentUid && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); openModal({ kind: 'deleteBoard', boardId: board.id!, boardName: board.name }); }}
                                        className="text-slate-600 hover:text-rose-400 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0"
                                        title={t.delete || 'Удалить'}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                                            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-600 mt-0.5">
                                {board.members.length} {t.membersShort || 'уч.'} · {board.members.filter(isBot).length} AI
                            </div>
                        </div>
                    ))}
                </div>
            </aside>

            {/* Channel list */}
            {activeBoard && (
                <aside className={`${activeChannelId ? 'hidden md:flex' : 'flex'} w-full md:w-48 shrink-0 border-r border-slate-800 bg-slate-900/20 flex-col`}>
                    <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                        <span className="font-mono text-[10px] uppercase tracking-widest text-indigo-400 font-bold flex items-center">
                            <button
                                onClick={() => setActiveBoardId(null)}
                                className="md:hidden mr-2 text-slate-500 hover:text-white transition-colors"
                                title={t.backToBoards || 'К доскам'}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>
                            {t.channels || 'Каналы'}
                        </span>
                        <button
                            onClick={() => openModal({ kind: 'createChannel' })}
                            className="text-slate-500 hover:text-indigo-400 transition-colors"
                            title={t.createChannel || 'Создать канал'}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                        {channels.map(channel => (
                            <div
                                key={channel.id}
                                onClick={() => setActiveChannelId(channel.id!)}
                                className={`group px-3 py-1.5 rounded-md cursor-pointer flex items-center justify-between transition-all ${activeChannelId === channel.id
                                    ? 'bg-indigo-950/40 text-indigo-300'
                                    : 'text-slate-500 hover:bg-slate-800/50 hover:text-slate-300'
                                    }`}
                            >
                                <span className={`text-sm truncate font-mono ${isChannelUnread(channel, reads, currentUid || '') ? 'text-white font-bold' : ''}`}>
                                    {isChannelUnread(channel, reads, currentUid || '') && (
                                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 mr-1.5 align-middle" />
                                    )}
                                    #{channel.name}{channel.deleting && ` · ${t.cleanupPending}`}
                                </span>
                                {activeBoard.ownerId === currentUid && (channels.length > 1 || channel.deleting) && (
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            openModal({ kind: 'deleteChannel', channelId: channel.id!, channelName: channel.name });
                                        }}
                                        className="text-slate-600 hover:text-rose-400 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0"
                                        title={t.delete || 'Удалить'}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor">
                                            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                                        </svg>
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                </aside>
            )}

            {/* Message area */}
            <section className={`${activeChannelId ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0`}>
                {!activeBoard ? (
                    <div className="flex-1 flex items-center justify-center text-slate-600 text-sm px-8 text-center">
                        {t.selectOrCreateBoard || 'Выберите доску или создайте новую'}
                    </div>
                ) : (
                    <>
                        <header className="min-h-14 shrink-0 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap px-3 md:px-5 py-2">
                            <button
                                onClick={() => setActiveChannelId(null)}
                                className="md:hidden mr-3 shrink-0 text-slate-500 hover:text-white transition-colors"
                                title={t.backToChannels || 'К каналам'}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>

                            <div className="min-w-[7rem] flex-1">
                                <div className="font-mono text-sm text-slate-200 truncate">
                                    #{activeChannel?.name || '—'}
                                </div>
                                <div className="text-[10px] text-slate-600 truncate">{activeBoard.name}</div>
                            </div>

                            {/* Today's model usage, on this user's own key. */}
                            {spendOn(spend).requests > 0 && (
                                <div
                                    className="text-[10px] font-mono text-slate-500 shrink-0 md:px-2"
                                    title={t.spendHint || 'Запросы к модели с вашего ключа за сегодня. Платит тот, кто упомянул бота.'}
                                >
                                    {t.today || 'сегодня'}: {spendOn(spend).requests}{dailyLimitOf(settings) > 0 ? ` / ${dailyLimitOf(settings)}` : ''} {t.requestsShort || 'запр.'} · {formatTokens(spendOn(spend).tokens)} {t.tokensShort || 'ток.'}{spendOn(spend).cost ? ` · ${formatCost(spendOn(spend).cost!)}` : ''}
                                </div>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 md:gap-2 min-w-0">
                                {isPipedreamConfigured() && (
                                    <button
                                        onClick={() => setShowCatalog(true)}
                                        className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border border-emerald-500/30 bg-emerald-950/20 text-emerald-300 hover:bg-emerald-900/30 transition-all"
                                        title={t.toolCatalog || 'Инструменты'}
                                    >
                                        ⚒ {t.tools || 'Инструменты'}
                                    </button>
                                )}

                                {activeChannelId && (
                                    <button
                                        onClick={() => togglePanel('memory')}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all ${showMemory
                                            ? 'bg-amber-950/30 border-amber-500/30 text-amber-300'
                                            : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}
                                        title={t.memoryHint || 'Что боты помнят о канале и доске'}
                                    >
                                        {t.memory || 'Память'}
                                    </button>
                                )}
                                {activeChannelId && <Hint id="memory" />}

                                {activeChannelId && (
                                    <button
                                        onClick={() => togglePanel('computer')}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all ${showComputer
                                            ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                                            : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}
                                        title={t.computerHint || 'Компьютер доски: файлы, которые остаются между разговорами'}
                                    >
                                        {t.computer || 'Компьютер'}
                                    </button>
                                )}
                                {activeChannelId && <Hint id="computer" />}

                                {activeChannelId && (
                                    <button
                                        onClick={() => togglePanel('schedules')}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all ${sidePanel === 'schedules'
                                            ? 'bg-amber-950/30 border-amber-500/30 text-amber-300'
                                            : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}
                                        title={t.schedulesHint || 'Бот по расписанию: например, каждое утро сводка'}
                                    >
                                        {t.schedules || 'Расписание'}
                                    </button>
                                )}
                                {activeChannelId && <Hint id="schedules" />}

                                {activeChannelId && (
                                    <button
                                        onClick={() => openModal({ kind: 'discussion' })}
                                        disabled={meetingBusy}
                                        className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border border-indigo-500/30 bg-indigo-950/30 text-indigo-300 hover:bg-indigo-900/40 transition-all disabled:opacity-40"
                                    >
                                        {t.discussion || 'Совещание'}
                                    </button>
                                )}
                                {activeChannelId && <Hint id="meeting" />}

                                <button
                                    onClick={() => setShowPapers('list')}
                                    className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                                >
                                    {t.papers || 'Статьи'}
                                </button>
                                {showPapers && <PaperLibrary
                                    start={showPapers}
                                    key={activeBoard.id}
                                    board={activeBoard}
                                    place={{
                                        settings, pro, onProRequired,
                                        channels: channels.map(c => ({ id: c.id!, name: c.name })),
                                        channelId: activeChannelId || '',
                                        bots: activeBoard.members.filter(m => isBot(m) && canReplyOnServer([m])).map(m => m.name)
                                    }}
                                    onClose={() => setShowPapers(false)}
                                />}

                                <button
                                    onClick={() => setDecisions({})}
                                    className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                                >
                                    {t.decisions || 'Решения'}
                                </button>
                                {decisions && (
                                    <DecisionLog
                                        key={activeBoard.id}
                                        board={activeBoard}
                                        settings={settings}
                                        channelName={activeChannel?.name || ''}
                                        channelNames={Object.fromEntries(channels.map(c => [c.id!, c.name]))}
                                        messages={messages}
                                        from={decisions.from}
                                        onOpenSource={source => {
                                            setDecisions(null);
                                            setActiveChannelId(source.channelId);
                                            openThread(source.threadId);
                                        }}
                                        onClose={() => setDecisions(null)}
                                    />
                                )}

                                <button
                                    onClick={() => setShowLabeling(true)}
                                    className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                                >
                                    {({ en: 'Labelling', kk: 'Белгілеу' } as Record<string, string>)[settings.language || ''] || 'Разметка'}
                                </button>
                                {showLabeling && <BlindLabeling key={activeBoard.id} board={activeBoard} settings={settings} channel={{ id: activeChannelId || '', name: activeChannel?.name || '' }} onClose={() => setShowLabeling(false)} />}

                                <button
                                    onClick={() => setShowCalculations(true)}
                                    className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                                >
                                    {calculationsButton(settings.language)}
                                </button>
                                {showCalculations && <Calculations key={activeBoard.id} board={activeBoard} settings={settings} onClose={() => setShowCalculations(false)} />}

                                {attachmentsAvailable() && <button
                                    onClick={() => setShowKaggle(true)}
                                    className="px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                                >
                                    {kaggleButton(settings.language)}
                                </button>}
                                {showKaggle && <KaggleRuns key={activeBoard.id} board={activeBoard} settings={settings} channel={{ id: activeChannelId || '', name: activeChannel?.name || '' }} onClose={() => setShowKaggle(false)} />}

                                <button
                                    onClick={() => togglePanel('members')}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-mono uppercase tracking-wider border transition-all ${showMembers
                                        ? 'bg-cyan-950/30 border-cyan-500/30 text-cyan-300'
                                        : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                                        }`}
                                >
                                    {t.members || 'Участники'} ({activeBoard.members.length})
                                </button>
                            </div>
                        </header>

                        {error && (
                            <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-rose-950/30 border border-rose-500/30 text-rose-300 text-xs flex justify-between items-center">
                                <span>{error}</span>
                                <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-300 ml-3">✕</button>
                            </div>
                        )}
                        {notice && (
                            <div className="mx-5 mt-3 px-3 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs">
                                {notice}
                            </div>
                        )}

                        {/* relative: on a phone the members panel overlays this
                            area. Positioned against the whole screen instead, it
                            covered the channel header — and with it the only
                            button that closes the panel. */}
                        <div className="flex-1 flex min-h-0 relative">
                            <div {...history.scrollProps} className="flex-1 overflow-y-auto p-5 space-y-4 min-w-0">
                                {history.status !== 'done' && (
                                    <button type="button" className="block mx-auto text-xs text-indigo-300" onClick={history.load} disabled={history.status === 'busy'}>
                                        {history.status === 'error' ? t.historyRetry : history.status === 'busy' ? t.historyLoading : t.historyOlder}
                                    </button>
                                )}
                                {activeBoard && history.status === 'done' && retentionNotice(activeBoard, settings.language) && (
                                    <p className="text-center text-xs text-slate-500">{retentionNotice(activeBoard, settings.language)}</p>
                                )}
                                {messages.length === 0 ? (
                                    <p className="text-center text-slate-600 text-xs py-12 leading-relaxed">
                                        {t.noMessages || 'Сообщений пока нет.'}<br />
                                        {t.mentionHint || 'Упомяните агента через @имя, чтобы он ответил.'}
                                    </p>
                                ) : messages.filter(msg => !msg.threadId).map(msg => (
                                    <React.Fragment key={msg.id}>
                                        {renderMessage(msg, (
                                            <button
                                                onClick={() => openThread(msg.id!)}
                                                className={`mt-1 text-[11px] font-mono ${replyCounts[msg.id!]
                                                    ? 'text-cyan-400/90 hover:text-cyan-300'
                                                    : 'text-slate-600 hover:text-cyan-300 md:opacity-0 md:group-hover:opacity-100'}`}
                                            >
                                                {replyCounts[msg.id!]
                                                    ? `💬 ${replyCounts[msg.id!]} ${t.repliesShort || 'отв.'}`
                                                    : `↳ ${t.replyInThreadShort || 'ответить в ветке'}`}
                                            </button>
                                        ))}
                                    </React.Fragment>
                                ))}

                                {tasksOffline && (
                                    <div role="status" className="text-xs text-amber-300">
                                        {t.tasksOffline}. <button className="underline" onClick={retryTasks}>{t.retryTasks}</button>
                                    </div>
                                )}
                                {serverTasks
                                    .filter(task => task.channelId === activeChannelId
                                        && (isActive(task) || Date.now() - (task.updatedAt || 0) < 10 * 60_000))
                                    .map(task => {
                                        const stale = isActive(task) && isGone(task);
                                        return (
                                            <div key={task.id} className="flex items-center justify-between pl-11 pr-2 py-2 gap-3">
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center space-x-2 text-sky-300 text-xs font-mono">
                                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isActive(task) && !stale ? 'bg-sky-400 animate-pulse' : task.status === 'failed' ? 'bg-rose-500' : 'bg-slate-500'}`}></span>
                                                        <span className="truncate" title={task.task}>
                                                            🛰 {t.onServer || 'сервер'} ·{' '}
                                                            {task.status === 'unconfirmed' ? t.taskUnconfirmed : stale ? (t.taskStale || 'нет вестей больше 20 минут')
                                                                : task.status === 'done' ? `${t.taskDone || 'готово'}${task.progress != null ? ` · ${task.progress}%` : ''}`
                                                                    : task.status === 'stopped' ? (t.taskStopped || 'остановлено')
                                                                        : task.status === 'failed' ? `${t.taskFailed || 'ошибка'}: ${task.error || ''}`
                                                                            : task.phase === 'waiting' ? `${t.taskWaiting || 'пауза до'} ${new Date(task.waitUntil || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                                                            : task.phase === 'planning' ? (t.orchPlanning || 'план…')
                                                                                : task.phase === 'checking' ? (t.orchChecking || 'проверка…')
                                                                                    : task.phase === 'finishing' ? (t.orchFinishing || 'итог…')
                                                                                        : `${t.step || 'шаг'} ${task.step}/${task.totalSteps} · ${task.bot || ''}`}
                                                            {task.cancelRequested && isActive(task) && !stale ? ` · ${t.stopping || 'останавливается'}` : ''}
                                                        </span>
                                                    </div>
                                                    {isActive(task) && (
                                                        <div className="h-1 mt-1.5 bg-slate-800 rounded-full overflow-hidden">
                                                            <div className="h-full bg-sky-500 transition-all duration-500" style={{ width: `${task.progress || 0}%` }} />
                                                        </div>
                                                    )}
                                                </div>
                                                {isActive(task) && (!task.cancelRequested || stale) && (
                                                    <button
                                                        onClick={() => cancelTask(task.id).catch(e => setError(e instanceof Error ? e.message : String(e)))}
                                                        className="shrink-0 px-2.5 py-1 rounded-md border border-rose-500/30 bg-rose-950/20 text-rose-300 text-[10px] font-mono uppercase tracking-wider hover:bg-rose-900/30 transition-colors"
                                                    >
                                                        {t.stop || 'Стоп'}
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}

                                {orchestration && (
                                    <div className="flex items-center justify-between pl-11 pr-2 py-2 gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center space-x-2 text-indigo-300 text-xs font-mono">
                                                <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full animate-pulse shrink-0"></span>
                                                <span className="truncate">
                                                    {orchestration.phase === 'planning' && (t.orchPlanning || 'оркестратор составляет план…')}
                                                    {orchestration.phase === 'working' && `${t.step || 'шаг'} ${orchestration.step}/${orchestration.totalSteps} · ${orchestration.bot}`}
                                                    {orchestration.phase === 'checking' && (t.orchChecking || 'проверка результата…')}
                                                    {orchestration.phase === 'finishing' && (t.orchFinishing || 'сводка итога…')}
                                                </span>
                                            </div>
                                            <div className="h-1 mt-1.5 bg-slate-800 rounded-full overflow-hidden">
                                                <div className="h-full bg-indigo-500 transition-all duration-500" style={{ width: `${orchestration.progress}%` }} />
                                            </div>
                                        </div>
                                        <button
                                            onClick={stopMeeting}
                                            className="shrink-0 px-2.5 py-1 rounded-md border border-rose-500/30 bg-rose-950/20 text-rose-300 text-[10px] font-mono uppercase tracking-wider hover:bg-rose-900/30 transition-colors"
                                        >
                                            {t.stop || 'Стоп'}
                                        </button>
                                    </div>
                                )}

                                {isRunning && (
                                    <div className="flex items-center space-x-2 text-emerald-400 text-xs font-mono pl-11">
                                        <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
                                        <span>{t.sandboxRunning || 'выполняется в облачной песочнице…'}</span>
                                    </div>
                                )}
                                <LiveReplies drafts={drafts} liveReply={isAgentThinking && !discussionProgress ? liveReply : null} />
                                {isAgentThinking && !discussionProgress && !liveReply?.text && !drafts.some(d => d.text) && (
                                    <div className="flex items-center space-x-2 text-indigo-400 text-xs font-mono pl-11">
                                        <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full animate-pulse"></span>
                                        <span>{liveReply ? `${liveReply.bot}: ` : ''}{t.agentThinking || 'агент печатает...'}</span>
                                    </div>
                                )}

                                {discussionProgress && (
                                    <div className="flex items-center justify-between pl-11 pr-2 py-2">
                                        <div className="flex items-center space-x-2 text-indigo-400 text-xs font-mono min-w-0">
                                            <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full animate-pulse shrink-0"></span>
                                            <span className="truncate">
                                                {discussionProgress.bot} · {t.turn || 'ход'} {discussionProgress.turn}/{discussionProgress.total}
                                            </span>
                                        </div>
                                        <button
                                            onClick={stopMeeting}
                                            className="shrink-0 ml-3 px-2.5 py-1 rounded-md border border-rose-500/30 bg-rose-950/20 text-rose-300 text-[10px] font-mono uppercase tracking-wider hover:bg-rose-900/30 transition-colors"
                                        >
                                            {t.stop || 'Стоп'}
                                        </button>
                                    </div>
                                )}

                            </div>

                            {showMemory && activeChannelId && (
                                <MemoryPanel
                                    boardId={activeBoard.id!}
                                    channelId={activeChannelId}
                                    isOwner={activeBoard.ownerId === currentUid}
                                    language={settings.language}
                                    settings={settings}
                                    pro={pro}
                                    onProRequired={onProRequired}
                                    onClose={() => setSidePanel(null)}
                                />
                            )}

                            {sidePanel === 'thread' && openThreadId && (
                                <ThreadPanel
                                    root={messages.find(m => m.id === openThreadId) || null}
                                    replies={messages.filter(m => m.threadId === openThreadId)}
                                    draft={threadDraft}
                                    language={settings.language}
                                    busy={isAgentThinking || isRunning}
                                    t={t}
                                    renderMessage={m => renderMessage(m)}
                                    onDraft={setThreadDraft}
                                    onSend={() => handleSend(openThreadId)}
                                    onClose={() => { setSidePanel(null); setOpenThreadId(null); }}
                                />
                            )}

                            {sidePanel === 'schedules' && activeBoard.id && activeChannel && currentUid && (
                                <SchedulesPanel
                                    boardId={activeBoard.id}
                                    channel={{ id: activeChannel.id!, name: activeChannel.name }}
                                    bots={activeBoard.members.filter(m => isBot(m) && canReplyOnServer([m])).map(m => m.name)}
                                    currentUid={currentUid}
                                    currentName={settings.agentName || 'User'}
                                    isOwner={activeBoard.ownerId === currentUid}
                                    settings={settings}
                                    t={t}
                                    onClose={() => setSidePanel(null)}
                                />
                            )}

                            {showComputer && activeBoard.id && (
                                <ComputerPanel
                                    boardId={activeBoard.id}
                                    language={settings.language}
                                    activity={messages.filter(m => m.terminal?.length).length}
                                    onClose={() => setSidePanel(null)}
                                />
                            )}

                            {showMembers && (
                                <MembersPanel
                                    activeBoard={activeBoard}
                                    currentUid={currentUid}
                                    savedBots={savedBots}
                                    t={t}
                                    language={settings.language}
                                    onClose={() => setSidePanel(null)}
                                    onViewProfile={onViewProfile}
                                    onSaveBot={member => handleSaveBot(member).catch(e => setError(e instanceof Error ? e.message : String(e)))}
                                    onRemove={async member => {
                                        if (!(await confirm({ message: `${t.removeMemberConfirm || 'Убрать с доски'}: ${member.name}?`, danger: true }))) return;
                                        removeMember(activeBoard.id!, member.id).catch(e => setError(String(e)));
                                    }}
                                    openModal={openModal}
                                />
                            )}
                        </div>

                        {/* Composer */}
                        <div className="shrink-0 border-t border-slate-800 p-4">
                            {pending.length > 0 && (
                                <div className="flex flex-wrap gap-2 mb-3">
                                    {pending.map((file, index) => (
                                        <span
                                            key={`${file.name}-${index}`}
                                            className="inline-flex items-center space-x-2 px-2 py-1 rounded-lg bg-slate-800/60 border border-slate-700 text-[11px] text-slate-300"
                                        >
                                            <span className="truncate max-w-[160px]">{file.name}</span>
                                            <span className="text-slate-600">{formatSize(file.size)}</span>
                                            <button
                                                onClick={() => setPending(prev => prev.filter((_, i) => i !== index))}
                                                className="text-slate-500 hover:text-rose-400 transition-colors"
                                            >
                                                ✕
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}

                            <div className="flex items-end space-x-3">
                                {attachmentsAvailable() && (
                                    <>
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            multiple
                                            hidden
                                            onChange={(e) => {
                                                handlePickFiles(e.target.files);
                                                // Reset so picking the same file twice still fires.
                                                e.target.value = '';
                                            }}
                                        />
                                        <button
                                            onClick={() => fileInputRef.current?.click()}
                                            disabled={uploading || !activeChannelId}
                                            title={t.attachFile || 'Прикрепить файл'}
                                            className="h-[46px] w-[46px] shrink-0 rounded-xl border border-slate-700 text-slate-400 hover:text-cyan-400 hover:border-cyan-500/40 transition-colors disabled:opacity-40"
                                        >
                                            📎
                                        </button>
                                    </>
                                )}

                                <FormulaButton fieldId="board-message" value={draft} onChange={setDraft} disabled={!activeChannelId} language={settings.language}
                                    className="h-[46px] w-[46px] shrink-0 rounded-xl border border-slate-700 text-slate-400 hover:text-cyan-400 hover:border-cyan-500/40 transition-colors disabled:opacity-40" />
                                <textarea
                                    id="board-message"
                                    value={draft}
                                    onChange={(e) => setDraft(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    disabled={!activeChannelId}
                                    placeholder={activeChannel
                                        // The full hint wraps to a second line on a phone,
                                        // where the field is one line tall — so it is cut in
                                        // half rather than shown.
                                        ? (isWide
                                            ? `#${activeChannel.name}  ·  @${t.mentionAgentShort || 'бот'}  ·  /sh ${t.terminalShort || 'терминал'}`
                                            : `#${activeChannel.name}  ·  @${t.mentionAgentHint || 'имя'}`)
                                        : (t.noChannel || 'Создайте канал')}
                                    className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors resize-none h-[46px] max-h-32 disabled:opacity-40"
                                />
                                <button
                                    onClick={() => handleSend()}
                                    disabled={(!draft.trim() && pending.length === 0) || !activeChannelId || uploading || isRunning}
                                    className="h-[46px] px-5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-600 text-white text-sm font-bold transition-all active:scale-95 shrink-0"
                                >
                                    {uploading ? '...' : (t.send || 'Отпр.')}
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </section>

            {advisorTask && activeBoard && currentUid && (
                <ToolAdvisor
                    task={advisorTask}
                    bots={activeBoard.members.filter(isBot)}
                    boardId={activeBoard.id!}
                    ownerId={currentUid}
                    settings={settings}
                    onCodeFiles={files => setCodeToSave(files)}
                    onBotCreated={name => setAutoPick(prev => [...prev, name])}
                    onClose={() => setAdvisorTask(null)}
                />
            )}

            {codeToSave && codeToSave.length > 0 && (
                <CodeSaveDialog
                    files={codeToSave}
                    settings={settings}
                    onSaveToBoard={attachmentsAvailable() ? saveCodeToBoard : undefined}
                    onClose={() => setCodeToSave(null)}
                />
            )}

            {lightbox && (
                <ImageLightbox
                    url={lightbox.url}
                    name={lightbox.name}
                    zoomLabel={t.actualSize || 'увеличить'}
                    fitLabel={t.fitToWindow || 'вписать'}
                    onClose={() => setLightbox(null)}
                />
            )}

            {pendingTool && (
                <ToolApprovalDialog
                    request={pendingTool}
                    rememberAnswer={rememberAnswer}
                    canRemember={Boolean(onUpdateSettings) && canRemember('deny', pendingTool.foreign, pendingTool.tool)}
                    language={settings.language}
                    t={t}
                    onRemember={setRememberAnswer}
                    onAnswer={answerToolApproval}
                />
            )}

            {showCatalog && (
                <ToolCatalog
                    language={settings.language}
                    onClose={() => {
                        setShowCatalog(false);
                        // Newly connected services should appear in the bot dialog.
                        if (isPipedreamConfigured()) {
                            listConnectedAccounts().then(setPipedreamAccounts).catch(() => { });
                        }
                    }}
                    onPick={(modal?.kind === 'createBot' || modal?.kind === 'editBot') ? (slug) => {
                        // Added to the servers already chosen, not in place of them.
                        setBotToolUrl(prev => [...new Set([...splitUrls(prev), toolServerUrlFor(slug)])].join('\n'));
                        setShowCatalog(false);
                    } : undefined}
                />
            )}

            {/* Dialogs — replaces window.prompt/confirm, which browsers may block */}
            {modal && (
                <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <form
                        onSubmit={(e) => { e.preventDefault(); handleModalSubmit(); }}
                        className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-sm w-full p-6 max-h-[92vh] overflow-y-auto animate-in fade-in zoom-in duration-200"
                    >
                        <h3 className="text-lg font-bold font-display text-white mb-1">
                            {modal.kind === 'createBoard' && (t.createBoard || 'Создать доску')}
                            {modal.kind === 'createChannel' && (t.createChannel || 'Создать канал')}
                            {modal.kind === 'addHuman' && (t.addHuman || 'Добавить человека')}
                            {modal.kind === 'createBot' && <>{t.createBot || 'Создать бота'} <Hint id="bots" always /></>}
                            {modal.kind === 'cloneAgent' && (t.cloneAgent || 'Бот из персоны')}
                            {modal.kind === 'library' && (t.myBots || 'Мои боты')}
                            {modal.kind === 'discussion' && <>{t.discussion || 'Совещание ботов'} <Hint id="meeting" always /></>}
                            {modal.kind === 'editBot' && `${t.editBot || 'Изменить бота'} · ${modal.botName}`}
                            {modal.kind === 'deleteBoard' && (t.deleteBoard || 'Удалить доску')}
                            {modal.kind === 'deleteChannel' && (t.deleteChannel || 'Удалить канал')}
                        </h3>

                        <p className="text-slate-500 text-xs mb-4">
                            {modal.kind === 'createBoard' && (t.boardNameHint || 'Название нового пространства')}
                            {modal.kind === 'createChannel' && (t.channelNameHint || 'Название канала внутри доски')}
                            {modal.kind === 'addHuman' && (t.memberPickHint || 'Найдите человека в Потоке и добавьте в доску')}
                            {modal.kind === 'createBot' && (t.botHint || 'Бот отвечает на @имя. Токены тратит тот, кто его упомянул. Сохранённого в «Мои боты» можно добавить в любую свою доску.')}
                            {modal.kind === 'library' && (t.myBotsHint || 'Боты, сохранённые для повторного использования: промпт, модель и инструменты. Токены инструментов не сохраняются — они остаются в настройках этого браузера.')}
                            {modal.kind === 'cloneAgent' && (t.cloneHint || 'Копия чужой персоны в вашей доске. Автору это ничего не стоит — платит тот, кто упомянул бота.')}
                            {modal.kind === 'discussion' && (meetingMode === 'orchestrator'
                                ? (t.orchestratorHint || 'Оркестратор составит план, раздаст шаги подходящим ботам, после каждого шага проверит прогресс и закончит, когда задача выполнена. В конце — итог и степень выполнения.')
                                : (t.discussionHint || 'Боты выскажутся по очереди, по кругу. Каждый ход — один запрос к модели с вашего ключа.'))}
                            {modal.kind === 'editBot' && (t.editBotHint || 'Имя, промпт, модель и инструменты можно менять в любой момент — бот подхватит их со следующего ответа.')}
                            {modal.kind === 'deleteBoard' && `«${modal.boardName}» — ${t.boardDeleteConfirm || 'доска, каналы и все сообщения будут удалены безвозвратно.'}`}
                            {modal.kind === 'deleteChannel' && `#${modal.channelName} — ${t.channelDeleteConfirm || 'все сообщения и вложения канала будут удалены безвозвратно, у всех участников доски.'}`}
                        </p>

                        {isSubmitting && isDestructiveModal(modal) && (
                            <p role="status" className="mb-4 text-xs text-amber-300 animate-pulse">{t.deletingHint}</p>
                        )}

                        {modal.kind === 'library' && (
                            <div className="mb-4 max-h-72 overflow-y-auto space-y-1 border border-slate-800 rounded-lg p-2">
                                {savedBots.length === 0 ? (
                                    <p className="text-[11px] text-slate-600 p-3 text-center leading-relaxed">
                                        {t.noSavedBots || 'Пока пусто. Нажмите ☆ у бота в списке участников или оставьте галочку «Сохранить в мои боты» при создании.'}
                                    </p>
                                ) : savedBots.map(saved => (
                                    <div key={saved.id} className="px-3 py-2 rounded-md border border-slate-800 bg-slate-950/40">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-sm text-indigo-200 truncate">@{saved.name}</span>
                                            <span className="flex gap-1 shrink-0">
                                                <button
                                                    type="button"
                                                    disabled={isSubmitting}
                                                    onClick={async () => {
                                                        setIsSubmitting(true);
                                                        setError(null);
                                                        try { await handleAddSavedBot(saved); }
                                                        catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                                                        finally { setIsSubmitting(false); }
                                                    }}
                                                    className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 text-[10px] font-mono uppercase disabled:opacity-40"
                                                >
                                                    {t.add || 'Добавить'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => currentUid && removeBotFromLibrary(currentUid, saved.id)
                                                        .catch(e => setError(e instanceof Error ? e.message : String(e)))}
                                                    className="px-1.5 py-1 rounded border border-slate-700 text-slate-500 hover:text-rose-300 text-[10px]"
                                                    title={t.removeFromMyBots || 'Убрать из «Моих ботов»'}
                                                >
                                                    ✕
                                                </button>
                                            </span>
                                        </div>
                                        <p className="text-[10px] text-slate-500 line-clamp-2 mt-1">{saved.systemPrompt || (t.emptyPrompt || 'Промпт не задан')}</p>
                                        {(saved.model || saved.toolServerUrls.length > 0) && (
                                            <p className="text-[9px] font-mono text-emerald-500/70 truncate mt-0.5">
                                                {saved.model ? `◈ ${saved.model} ` : ''}
                                                {saved.toolServerUrls.length ? `⚒ ${saved.toolServerUrls.map(u => { try { return new URL(u).hostname; } catch { return u; } }).join(', ')}` : ''}
                                            </p>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        {modal.kind === 'cloneAgent' && (
                            <div className="mb-4 max-h-44 overflow-y-auto space-y-1 border border-slate-800 rounded-lg p-2">
                                {clonable.length === 0 ? (
                                    <p className="text-[11px] text-slate-600 p-3 text-center leading-relaxed">
                                        {t.noClonable || 'Нет доступных персон. Автор должен разрешить это в настройках профиля.'}
                                    </p>
                                ) : clonable.map(profile => (
                                    <button
                                        key={profile.uid}
                                        type="button"
                                        onClick={() => {
                                            setSelectedClone(profile);
                                            setModalInput(profile.agentName);
                                        }}
                                        className={`w-full text-left px-3 py-2 rounded-md border transition-all ${selectedClone?.uid === profile.uid
                                            ? 'bg-indigo-950/40 border-indigo-500/40 text-indigo-200'
                                            : 'border-transparent text-slate-400 hover:bg-slate-800/50'
                                            }`}
                                    >
                                        <span className="text-sm block truncate">{profile.agentName}</span>
                                        <span className="text-[10px] text-slate-600 block truncate">
                                            {profile.agentRole || '—'}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {modal.kind === 'discussion' && (
                            <>
                                <div className="flex space-x-1 mb-3">
                                    {([
                                        ['orchestrator', t.modeOrchestrator || 'Оркестратор'],
                                        ['round', t.modeRound || 'По кругу']
                                    ] as const).map(([value, label]) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => setMeetingMode(value)}
                                            className={`flex-1 py-2 rounded-lg border text-[10px] font-mono uppercase tracking-wider transition-all ${meetingMode === value
                                                ? 'bg-indigo-950/50 border-indigo-500/40 text-indigo-200'
                                                : 'border-slate-700 text-slate-500 hover:border-slate-500'}`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                                {/* A new board has no bots yet: say what to do instead of
                                    showing an empty list and a disabled button. */}
                                {!activeBoard?.members.some(isBot) && (
                                    <div className="mb-4 p-3 rounded-lg border border-amber-500/30 bg-amber-950/10 space-y-2">
                                        <p className="text-[11px] text-amber-200/90 leading-relaxed">
                                            {t.noBotsForMeeting || 'В доске пока нет ботов. Создайте их — или опишите задачу ниже и нажмите «Подобрать инструменты»: оркестратор предложит нужных ботов и создаст их по одному нажатию.'}
                                        </p>
                                        {activeBoard?.ownerId === currentUid && (
                                            <button
                                                type="button"
                                                onClick={() => openModal({ kind: 'createBot' })}
                                                className="w-full py-1.5 rounded-lg border border-indigo-500/30 text-indigo-200 text-[10px] font-mono uppercase tracking-wider hover:bg-indigo-950/40"
                                            >
                                                + {t.createBot || 'Создать бота'}
                                            </button>
                                        )}
                                    </div>
                                )}
                                <div className="mb-4 space-y-1 max-h-36 overflow-y-auto border border-slate-800 rounded-lg p-2">
                                    {activeBoard?.members.filter(isBot).map(bot => {
                                        const picked = discussionBots.includes(bot.id);
                                        const full = discussionBots.length >= MAX_DISCUSSION_BOTS;

                                        return (
                                            <button
                                                key={bot.id}
                                                type="button"
                                                disabled={!picked && full}
                                                onClick={() => setDiscussionBots(prev =>
                                                    picked ? prev.filter(id => id !== bot.id) : [...prev, bot.id]
                                                )}
                                                className={`w-full text-left px-3 py-2 rounded-md border transition-all disabled:opacity-30 ${picked
                                                    ? 'bg-indigo-950/40 border-indigo-500/40 text-indigo-200'
                                                    : 'border-transparent text-slate-400 hover:bg-slate-800/50'
                                                    }`}
                                            >
                                                <span className="text-sm">{picked ? '☑' : '☐'} {bot.name}</span>
                                            </button>
                                        );
                                    })}
                                </div>

                                {meetingMode === 'orchestrator' ? (
                                <div className="mb-4">
                                    <label className="block text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-2">
                                        {t.maxSteps || 'Шагов не больше'}: {maxSteps}
                                    </label>
                                    <input
                                        type="range"
                                        min={1}
                                        max={MAX_ORCHESTRATED_STEPS}
                                        value={maxSteps}
                                        onChange={(e) => setMaxSteps(Number(e.target.value))}
                                        className="w-full accent-indigo-500"
                                    />
                                    <p className="text-[10px] text-slate-600 mt-1 font-mono leading-relaxed">
                                        {t.orchCost || 'до'} {estimateOrchestrationRequests(maxSteps, toolPolicy !== 'off' ? MAX_REQUESTS_PER_TURN : 1)} {t.requestsCeiling || 'запросов в худшем случае; обычно меньше — оркестратор заканчивает, когда цель достигнута'}
                                    </p>
                                    {serverTasksAvailable() && (
                                        <label className="mt-3 flex items-start gap-2 p-2 rounded-lg border border-sky-500/20 bg-sky-950/10 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={runOnServer}
                                                onChange={(e) => {
                                                    setRunOnServer(e.target.checked);
                                                    // Nobody is there to approve calls on the server.
                                                    if (e.target.checked) setToolPolicy(p => p === 'ask' ? 'auto' : p);
                                                }}
                                                className="mt-0.5 accent-sky-500"
                                            />
                                            <span className="text-[10px] leading-relaxed text-slate-400">
                                                <span className="text-sky-300 font-bold block">{t.runOnServer || 'На сервере'} <Hint id="server-tasks" always /></span>
                                                {t.runOnServerHint || 'Задача продолжится, даже если закрыть вкладку. Сервер получит ваш ключ API и право действовать от вашего имени на время задачи — в зашифрованном виде; подтверждать вызовы инструментов там некому.'}
                                            </span>
                                        </label>
                                    )}
                                    {runOnServer && activeBoard?.members.some(m => discussionBots.includes(m.id) && toolServersOf(m).some(isLocalUrl)) && (
                                        <p className="text-[10px] text-amber-400/80 mt-2 leading-relaxed">
                                            {t.localToolsWarning || 'Инструменты на 127.0.0.1 (мост, Docker) с сервера недоступны — боты их не увидят.'}
                                        </p>
                                    )}
                                </div>
                                ) : (
                                <div className="mb-4">
                                    <label className="block text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-2">
                                        {t.rounds || 'Кругов'}: {discussionRounds}
                                    </label>
                                    <input
                                        type="range"
                                        min={1}
                                        max={MAX_DISCUSSION_ROUNDS}
                                        value={discussionRounds}
                                        onChange={(e) => setDiscussionRounds(Number(e.target.value))}
                                        className="w-full accent-indigo-500"
                                    />
                                    <p className="text-[10px] text-slate-600 mt-1 font-mono">
                                        {discussionBots.length} × {discussionRounds} = {discussionBots.length * discussionRounds} {t.turnsTotal || 'ходов (запросов к модели)'}
                                        {toolPolicy !== 'off' && (
                                            <span className="block mt-1 text-amber-500/80">
                                                {t.withToolsUpTo || 'с инструментами — до'} {estimateDiscussionRequests(discussionBots.length, discussionRounds, MAX_REQUESTS_PER_TURN)} {t.requestsTotal || 'запросов: бот может несколько раз сходить за данными, прежде чем ответить'}
                                            </span>
                                        )}
                                    </p>
                                </div>
                                )}

                                {activeBoard?.members.some(m => discussionBots.includes(m.id) && toolServersOf(m).length > 0) && (
                                    <div className="mb-4">
                                        <label className="block text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-2">
                                            {t.toolAccess || 'Доступ к инструментам'} <Hint id="tool-policy" always />
                                        </label>
                                        <div className="flex space-x-1">
                                            {([
                                                ['off', t.toolsOff || 'Выключить'],
                                                ['ask', t.toolsAsk || 'С подтверждением'],
                                                ['auto', t.toolsAuto || 'Полный']
                                            ] as [ToolPolicy, string][])
                                                .filter(([value]) => !(runOnServer && meetingMode === 'orchestrator' && value === 'ask'))
                                                .map(([value, label]) => (
                                                <button
                                                    key={value}
                                                    type="button"
                                                    onClick={() => setToolPolicy(value)}
                                                    className={`flex-1 py-2 rounded-lg border text-[10px] font-mono uppercase tracking-wider transition-all ${toolPolicy === value
                                                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                                                        : 'border-slate-700 text-slate-500 hover:border-slate-500'
                                                        }`}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                        <p className="text-[10px] text-slate-600 mt-1.5 leading-relaxed">
                                            {toolPolicy === 'auto'
                                                ? (t.toolsAutoHint || 'Боты вызовут инструменты сами, без спроса. Это действия в ваших подключённых аккаунтах.')
                                                : toolPolicy === 'ask'
                                                    ? (t.toolsAskHint || 'Каждый вызов покажем и спросим разрешения.')
                                                    : (t.toolsOffHint || 'Боты обсудят задачу, не трогая внешние сервисы.')}
                                        </p>
                                    </div>
                                )}

                                <textarea
                                    autoFocus
                                    value={botPrompt}
                                    onChange={(e) => setBotPrompt(e.target.value)}
                                    placeholder={t.taskPlaceholder || 'Задача: собрать 3 варианта слогана для баннера и выбрать лучший, с обоснованием.'}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-xs h-24 resize-none mb-2 font-mono"
                                />
                                <button
                                    type="button"
                                    disabled={!botPrompt.trim()}
                                    onClick={() => setAdvisorTask(botPrompt.trim())}
                                    className="w-full mb-4 py-2 rounded-lg border border-dashed border-cyan-500/40 text-cyan-300 text-[10px] font-mono uppercase tracking-wider hover:bg-cyan-950/30 disabled:opacity-40"
                                    title={t.toolAdvisorHint || 'Оркестратор проверит, каких инструментов не хватает, и предложит подключить их, создать бота или свой MCP'}
                                >
                                    🧩 {t.toolAdvisor || 'Подобрать инструменты'}
                                </button>
                            </>
                        )}

                        {modal.kind === 'addHuman' && (
                            <>
                                <input
                                    autoFocus
                                    type="text"
                                    value={peopleSearch}
                                    onChange={(e) => setPeopleSearch(e.target.value)}
                                    placeholder={t.searchPeople || 'Поиск по имени…'}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-sm mb-3"
                                />

                                <div className="max-h-56 overflow-y-auto space-y-1 border border-slate-800 rounded-lg p-2 mb-4">
                                    {people.length === 0 ? (
                                        <p className="text-[11px] text-slate-600 p-3 text-center">
                                            {searchingPeople ? (t.searching || 'поиск…') : (t.nobodyFound || 'Никого не нашлось')}
                                        </p>
                                    ) : people.map(profile => {
                                        const already = Boolean(activeBoard?.memberIds.includes(profile.uid));

                                        return (
                                            <button
                                                key={profile.uid}
                                                type="button"
                                                disabled={already || isSubmitting}
                                                onClick={async () => {
                                                    setIsSubmitting(true);
                                                    setError(null);
                                                    try {
                                                        await handleAddPerson(profile);
                                                        closeModal();
                                                    } catch (e) {
                                                        setError(e instanceof Error ? e.message : String(e));
                                                    } finally {
                                                        setIsSubmitting(false);
                                                    }
                                                }}
                                                className="w-full flex items-center space-x-3 px-2 py-2 rounded-lg text-left transition-colors disabled:opacity-40 hover:bg-slate-800/60"
                                            >
                                                <span className="w-7 h-7 shrink-0 rounded-full bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center text-white text-[10px] font-bold uppercase">
                                                    {String(profile.agentName).charAt(0)}
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="text-sm text-slate-200 truncate block">{profile.agentName}</span>
                                                    <span className="text-[10px] text-slate-600 truncate block">
                                                        {already ? (t.alreadyMember || 'уже в доске') : (profile.agentRole || '')}
                                                    </span>
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </>
                        )}

                        {modal.kind === 'createBot' && (
                            <div className="mb-4 p-3 rounded-lg border border-indigo-500/20 bg-indigo-950/10">
                                <label className="block text-[9px] font-mono uppercase tracking-widest text-indigo-300 mb-2">
                                    ✨ {t.designFromDescription || 'Создать по описанию'}
                                </label>
                                <textarea
                                    value={botDescription}
                                    onChange={(e) => setBotDescription(e.target.value)}
                                    placeholder={t.botDescriptionPlaceholder || 'Например: бот, который ищет свежие новости по теме и делает короткую сводку с источниками'}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 transition-colors text-xs h-16 resize-none mb-2"
                                />
                                <button
                                    type="button"
                                    onClick={handleDesignBot}
                                    disabled={!botDescription.trim() || designing}
                                    className="w-full py-1.5 rounded-lg bg-indigo-700/60 hover:bg-indigo-600 text-white text-[10px] font-mono uppercase tracking-wider disabled:opacity-40 transition-colors"
                                >
                                    {designing ? (t.designing || 'пишу промпт…') : (t.designBot || 'Сгенерировать имя и промпт')}
                                </button>
                                {toolHint && (
                                    <p className="text-[10px] text-emerald-400/80 mt-2 leading-relaxed">⚒ {toolHint}</p>
                                )}
                            </div>
                        )}

                        {!isDestructiveModal(modal) && modal.kind !== 'discussion' && modal.kind !== 'addHuman' && modal.kind !== 'library' && (
                            <input
                                ref={modalInputRef}
                                autoFocus={modal.kind !== 'cloneAgent'}
                                type="text"
                                value={modalInput}
                                onChange={(e) => setModalInput(e.target.value)}
                                placeholder={
                                    modal.kind === 'addHuman' ? 'Neo'
                                        : modal.kind === 'createChannel' ? 'general'
                                            : (modal.kind === 'createBot' || modal.kind === 'editBot') ? (t.botNamePlaceholder || 'Аналитик')
                                                : modal.kind === 'cloneAgent' ? (t.botNameInBoard || 'Имя в доске')
                                                    : ''
                                }
                                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-sm mb-4"
                            />
                        )}

                        {(modal.kind === 'createBot' || modal.kind === 'editBot') && (
                            <>
                                <textarea
                                    value={botPrompt}
                                    onChange={(e) => setBotPrompt(e.target.value)}
                                    placeholder={t.botPromptPlaceholder || 'Ты помогаешь команде разбирать метрики. Отвечай кратко и по делу.'}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-xs h-24 resize-none mb-4 font-mono"
                                />

                                <div className="mb-3">
                                    <ModelPicker
                                        value={botModel}
                                        onChange={setBotModel}
                                        placeholder={`${t.botModelPlaceholder || 'Модель (необязательно), по умолчанию'}: ${settings.openRouterModel || say(settings.language).settings.fromSettings}`}
                                        language={settings.language}
                                        toolsOnly={botToolUrl.trim().length > 0}
                                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-xs font-mono"
                                    />
                                </div>
                                <label className="block text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-2">
                                    {t.toolServer || 'MCP-сервер инструментов'} · {t.optional || 'необязательно'} <Hint id="oauth-connectors" always /> <Hint id="mcp" />
                                </label>

                                {/* Tools every user can have without installing anything. */}
                                {isPipedreamConfigured() && (
                                    <div className="flex flex-wrap items-center gap-1 mb-2">
                                        {[
                                            { name: `🌐 ${t.cloudBrowser || 'Облачный браузер'}`, url: cloudBrowserUrl(), oauth: null as string | null },
                                            { name: '🧪 E2B', url: sandboxUrl('e2b'), oauth: null as string | null },
                                            { name: '🧪 Daytona', url: sandboxUrl('daytona'), oauth: null as string | null },
                                            { name: '🧮 Kaggle', url: kaggleToolsUrl(), oauth: null as string | null },
                                            { name: '☁ Cloud Run', url: cloudRunUrl(), oauth: null as string | null },
                                            ...OAUTH_PRESETS.map(p => ({ name: p.name, url: connectedMcpUrl(p.server), oauth: p.server }))
                                        ].map(preset => {
                                            const picked = splitUrls(botToolUrl).includes(preset.url);
                                            return (
                                                <span key={preset.url} className="inline-flex">
                                                    <button
                                                        type="button"
                                                        onClick={() => setBotToolUrl(prev => (picked
                                                            ? splitUrls(prev).filter(u => u !== preset.url)
                                                            : [...splitUrls(prev), preset.url]).join('\n'))}
                                                        className={`text-[10px] font-mono px-2 py-1 rounded-l border transition-all ${picked
                                                            ? 'bg-sky-950/50 border-sky-500/40 text-sky-200'
                                                            : 'border-slate-700 text-slate-400 hover:border-slate-500'}`}
                                                    >
                                                        {picked ? '✓ ' : ''}{preset.name}
                                                    </button>
                                                    {preset.oauth && (
                                                        <button
                                                            type="button"
                                                            onClick={() => startOAuthConnection(preset.oauth!).catch(e => setError(e instanceof Error ? e.message : String(e)))}
                                                            className="text-[10px] font-mono px-1.5 py-1 rounded-r border border-l-0 border-slate-700 text-amber-300/80 hover:text-amber-200"
                                                            title={t.signInOnce || 'Войти один раз — дальше бот работает от вашего аккаунта'}
                                                        >
                                                            🔑
                                                        </button>
                                                    )}
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}

                                {isPipedreamConfigured() && (
                                    <div className="flex flex-wrap items-center gap-1 mb-2">
                                        {pipedreamAccounts.filter(a => a.appSlug).map(account => {
                                            const url = toolServerUrlFor(account.appSlug!);
                                            const picked = splitUrls(botToolUrl).includes(url);

                                            return (
                                                <button
                                                    key={account.id}
                                                    type="button"
                                                    onClick={() => setBotToolUrl(prev => (picked
                                                        ? splitUrls(prev).filter(u => u !== url)
                                                        : [...splitUrls(prev), url]).join('\n'))}
                                                    className={`text-[10px] font-mono px-2 py-1 rounded border transition-all ${picked
                                                        ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                                                        : 'border-slate-700 text-slate-400 hover:border-slate-500'
                                                        }`}
                                                >
                                                    {picked ? '✓ ' : ''}{account.appName || account.appSlug}
                                                </button>
                                            );
                                        })}

                                        <button
                                            type="button"
                                            onClick={() => setShowCatalog(true)}
                                            className="text-[10px] font-mono px-2 py-1 rounded border border-dashed border-slate-600 text-slate-400 hover:border-emerald-500/40 hover:text-emerald-300 transition-all"
                                        >
                                            + {t.chooseService || 'выбрать сервис'}
                                        </button>
                                    </div>
                                )}
                                <textarea
                                    value={botToolUrl}
                                    onChange={(e) => { setBotToolUrl(e.target.value); setToolProbe({ state: 'idle', text: '' }); }}
                                    placeholder={'https://mcp.deepwiki.com/mcp\nhttp://127.0.0.1:8931/mcp'}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 transition-colors text-xs mb-2 font-mono h-16 resize-none"
                                />
                                {splitUrls(botToolUrl).length > 0 && (
                                    <div className="mb-2">
                                        <button
                                            type="button"
                                            onClick={handleProbeTools}
                                            disabled={toolProbe.state === 'loading'}
                                            className="text-[10px] font-mono px-2 py-1 rounded border border-emerald-500/30 text-emerald-300 hover:bg-emerald-950/30 disabled:opacity-40"
                                        >
                                            {toolProbe.state === 'loading' ? (t.checking || 'проверяю…') : (t.checkTools || 'Проверить инструменты')}
                                        </button>
                                        {toolProbe.text && (
                                            <pre className={`mt-2 text-[10px] whitespace-pre-wrap break-all leading-relaxed ${toolProbe.state === 'ok' ? 'text-emerald-400/90' : 'text-rose-300'}`}>
                                                {toolProbe.text}
                                            </pre>
                                        )}
                                    </div>
                                )}
                                {modal.kind === 'createBot' && (
                                    <label className="flex items-center gap-2 mb-3 text-[10px] text-amber-200/80 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={saveToLibrary}
                                            onChange={(e) => setSaveToLibrary(e.target.checked)}
                                            className="accent-amber-500"
                                        />
                                        ☆ {t.alsoSaveToMyBots || 'Сохранить и в «Мои боты» — для других досок'}
                                    </label>
                                )}
                                <p className="text-[10px] text-slate-600 mb-4 leading-relaxed">
                                    {t.toolServerHint || 'По одному адресу на строку. Подойдёт сервер, разрешающий запросы из браузера (CORS): mcp.deepwiki.com, mcp.linear.app, api.githubcopilot.com/mcp. Локальные серверы и Docker-контейнеры (браузер, файлы, код) подключаются через мост: npm run bridge — см. docs/agents.md.'}
                                </p>
                            </>
                        )}

                        {modal.kind === 'cloneAgent' && selectedClone && (
                            <div className="mb-4 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800">
                                <span className="text-[9px] font-mono uppercase tracking-wider text-slate-600 block mb-1">
                                    {t.clonedPrompt || 'Промпт персоны'}
                                </span>
                                <p className="text-[11px] text-slate-400 line-clamp-4 leading-relaxed">
                                    {selectedClone.agentPrompt || selectedClone.agentRole || (t.emptyPrompt || 'Промпт не задан')}
                                </p>
                            </div>
                        )}

                        {error && (
                            <div className="mb-4 px-3 py-2 rounded-lg bg-rose-950/30 border border-rose-500/30 text-rose-300 text-xs">
                                {error}
                            </div>
                        )}
                        {notice && modal.kind === 'library' && (
                            <div className="mb-4 px-3 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs">
                                {notice}
                            </div>
                        )}

                        <div className="flex space-x-3">
                            <button
                                type="button"
                                onClick={closeModal}
                                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 font-bold font-mono text-[10px] uppercase tracking-wider transition-colors"
                            >
                                {modal.kind === 'library' ? (t.close || 'Закрыть') : (t.cancel || 'Отмена')}
                            </button>
                            {modal.kind !== 'addHuman' && modal.kind !== 'library' && (
                            <button
                                type="submit"
                                disabled={
                                    isSubmitting ||
                                    (modal.kind === 'discussion'
                                        ? !botPrompt.trim() || discussionBots.length === 0
                                        : !isDestructiveModal(modal) && !modalInput.trim())
                                }
                                className={`flex-1 py-2.5 rounded-xl text-white font-bold font-mono text-[10px] uppercase tracking-wider shadow-lg transition-colors disabled:opacity-40 ${isDestructiveModal(modal)
                                    ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-900/20'
                                    : 'bg-cyan-600 hover:bg-cyan-500 shadow-cyan-900/20'
                                    }`}
                            >
                                {isSubmitting
                                    ? (isDestructiveModal(modal) ? t.deletingNow : '...')
                                    : isDestructiveModal(modal)
                                        ? (t.delete || 'Удалить')
                                        : modal.kind === 'discussion'
                                            ? (t.start || 'Запустить')
                                            : modal.kind === 'editBot'
                                                ? (t.save || 'Сохранить')
                                                : (t.create || 'Создать')}
                            </button>
                            )}
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
};

export default Boards;
