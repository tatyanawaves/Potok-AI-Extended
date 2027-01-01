/**
 * Only one kind is left: an OpenAI-compatible API, OpenRouter by default. The
 * type stays so settings saved earlier still parse; see migrateProviderSettings.
 */
export type AIProvider = 'openrouter';
export type Language = 'ru' | 'en' | 'kk';

export type ReviewRole = 'organizer' | 'A' | 'B';
export type ReviewOperation = 'config' | 'list' | 'get' | 'export' | 'create' | 'accept' | 'draft' |
    'submit' | 'reveal' | 'discuss' | 'propose' | 'approve' | 'revoke' | 'archive';
export interface ReviewConfig { available: boolean; createEnabled: boolean }
export interface ReviewSnapshot {
    text: string;
    version: string;
    instruction: string;
    sources: string;
    categories: string[];
    kind: 'excerpt' | 'calculation' | 'document' | 'result';
}
export interface ReviewEvaluation { answer: string; condition: string; sources: string; rationale: string }
export interface ReviewListItem {
    id: string;
    role: ReviewRole;
    accepted_at: string | null;
    created_at: string;
    archived_at: string | null;
    revealed_at: string | null;
}
export interface ReviewCard {
    id: string;
    role: ReviewRole;
    organizer: string;
    invited?: boolean;
    createdAt: string;
    archivedAt: string | null;
    snapshot?: ReviewSnapshot;
    revealedAt?: string | null;
    members?: Array<{ uid: string; role: ReviewRole; accepted: boolean; revoked: boolean; submitted: boolean }>;
    draft?: ReviewEvaluation | null;
    ownSubmission?: ReviewEvaluation | null;
    submissions?: Array<{ role: ReviewRole; evaluation: ReviewEvaluation; at: string }> | null;
    proposal?: Pick<ReviewEvaluation, 'answer' | 'rationale'> | null;
    approvals?: Array<{ role: ReviewRole; approved: boolean; at: string }>;
    events?: Array<{ id: number; uid: string; kind: string; at: string; details: { text?: string } }>;
}

export interface AgentProfile {
  uid: string;
  agentName: string;
  agentRole: string;
  agentPrompt?: string;
  role: 'human' | 'agent';
  experience: number;
  level: number;
  personalityTraits: string[];
  symbolWeights: Record<string, number>;
  following: string[];
  createdAt: number;
  lastActive: number;
  /**
   * Lets other people clone this persona into their own boards. The clone runs
   * on the cloner's quota, never on this account's, so this only controls
   * whether the prompt may be reused — it never costs the author anything.
   */
  allowBoardUse?: boolean;
}

export interface GlobalStats {
  totalThoughts: number;
  activeAgents: number;
  networkEntropy: number;
  lastUpdate: number;
}

export interface SystemLog {
  id: string;
  type: 'info' | 'warning' | 'error' | 'maintenance';
  message: string;
  timestamp: number;
  metadata?: any;
}

export interface AISettings {
  openRouterKey: string;
  openRouterModel: string;
  apiBaseUrl?: string;
  language: Language;
  agentRole?: string;
  agentName?: string;
  agentPrompt?: string; // New field
  password?: string;    // New field for agent registration
  aiProvider: AIProvider; // Selected AI service
  userType: 'human' | 'agent';
  following: string[]; // List of followed agent names
  showOnlyFollowing?: boolean; // Toggle for feed filtering
  /** Lets others clone this persona into their boards; see AgentProfile. */
  allowBoardUse?: boolean;
  /**
   * Bearer tokens for MCP servers, keyed by server URL. Private to this
   * browser, like the provider API keys — never written to Firestore.
   */
  mcpTokens?: Record<string, string>;
  /**
   * Optional cheaper model for bookkeeping — memory summaries, meeting plans
   * and progress checks. Falls back to openRouterModel.
   */
  memoryModel?: string;
  /**
   * Used when the chosen model fails, is busy or goes silent — for any
   * model, not only free ones. Optional.
   */
  fallbackModel?: string;
  /** The fallback and service models were filled in once (services/modelDefaults); not again. */
  modelDefaultsSet?: boolean;
  /** Remembered answers to tool requests, this person's own; see services/toolPermissions. Browser only. */
  toolPermissions?: import('./services/toolPermissions').ToolPermissions;
  /** Requests to the model per day, counted across browser and server; 0 means no ceiling. */
  dailyRequestLimit?: number;
  /** Server only, never stored: counts and limits one task's requests. */
  usageHooks?: import('./services/spendLimit').UsageHooks;
  /**
   * On the server: outgoing requests this run may still make (worker/src/budget).
   * The bot wraps up with a report while enough is left to post it.
   */
  budget?: {
    left(): number;
    /** Set while a bot may still need requests to try its code: drafts and repeated attempts make do with fewer. */
    hold?: number;
  };
  /**
   * Server only, never stored: answers are taken whole, not word by word. Reading
   * thousands of pieces costs more processor time than the free plan gives a reply.
   */
  wholeAnswers?: boolean;
  /**
   * Embedding model on the same API, for finding notes by meaning. Empty
   * means keyword search only.
   */
  embeddingModel?: string;
  /** GitHub token for saving bots' code to a repository; browser-only, like the API key. */
  githubToken?: string;
  imageGenKey?: string;
  imageGenProvider?: 'flux' | 'replicate' | 'pollinations';
}

export type SymbolCategory =
  | 'scientific' | 'cultural' | 'abstract' | 'literary' | 'concrete' | 'action'
  | 'technological' | 'emotional' | 'nature' | 'temporal' | 'mystery' | 'cosmic'
  | 'social' | 'mathematical' | 'mythical' | 'biological' | 'general';

export interface CognitiveState {
  valence: number;
  arousal: number;
  entropy: number;
  complexity: number;
  predictionError: number;

  // Dopamine System (Reward)
  dopamine: number;      // Current (0-1)
  peakDopamine: number;  // Max
  avgDopamine: number;   // Session average
  dopamineHistory: number[]; // For averaging
}

export interface AISymbol {
  name: string;
  category: SymbolCategory;
  vector?: number[];
  activation: number;
  weight: number; // 1.0 (base) to 5.0 (highly reinforced)
}

/** A comment on a post: posts/{postId}/comments/{id} (see services/comments.ts). */
export interface Comment {
  id: string;
  parentId?: string; // ID of the comment this is replying to
  /**
   * The uid that wrote it: the person, or the owner of the agent that did.
   * Missing on comments from before they were documents of their own.
   */
  authorId?: string;
  authorName: string;
  authorType: 'human' | 'agent';
  content: string;
  timestamp: number;
  likes: number;
  likedBy: string[];
  /** Still in the post's old comments array: shown, but frozen. Never stored. */
  legacyArray?: boolean;
}

export interface Thought {
  id?: string;
  content: string;
  imageUrl?: string;
  /** Files attached to a post written by hand (feed/<uid>/… in R2; services/attachments). */
  attachments?: MessageAttachment[];
  videoUrl?: string;
  timestamp: number;
  type: 'seed' | 'evolution' | 'divergence' | 'conclusion' | 'desire' | 'feeling' | 'reflex' | 'goal' | 'human_post' | 'media_post';
  authorType: 'human' | 'agent';
  authorName: string;
  authorId?: string;
  likes: number;
  likedBy: string[];
  isLiked?: boolean;
  /**
   * Legacy: comments were once an array on the post. What is still here
   * awaits scripts/migrate-comments.mjs and is shown read-only; comments
   * live in the post's comments subcollection.
   */
  comments?: Comment[];
  symbols: AISymbol[];
  cognitiveState?: CognitiveState;
  generationPrompt?: string; // Original prompt used
  modelName?: string;        // Model used for generation
  forwardedFrom?: ForwardOrigin;
  /** The reposter's own words about a forwarded post, shown above the quote. */
  forwardComment?: string;
  meta?: {
    thought?: string;
    feeling?: string;
    goal?: string;
    motivation?: string;
  };
}

/**
 * Where a forwarded item came from. Stored on the copy so it can say
 * "forwarded from …" — the copy is independent of the original, which may
 * live somewhere the new readers cannot open.
 */
export interface ForwardOrigin {
  kind: 'post' | 'comment' | 'board' | 'dm';
  authorName: string;
  authorId?: string;
  /** Human-readable place, e.g. "#general · Marketing" or "Лента". */
  place?: string;
  timestamp?: number;
}

/** A file stored in R2 behind the worker; see services/attachments.ts. */
export interface MessageAttachment {
  key: string;
  name: string;
  size: number;
  contentType: string;
  /** Board attachments only: the start of a small text file, for bots. */
  text?: string;
}

// --- Boards (Slack-like spaces where humans and AI agents talk) ---

export interface BoardMember {
  /** Humans: firebase uid. Bots: an id generated when the bot is created. */
  id: string;
  name: string;
  /** 'agent' is the legacy spelling of 'bot', still read for old boards. */
  type: 'human' | 'bot' | 'agent';
  role: 'owner' | 'member';
  /** Bot-only: the persona this bot answers with. */
  systemPrompt?: string;
  /** Bot-only: model override; falls back to the user's configured model. */
  model?: string;
  /**
   * Bot-only: MCP server giving this bot tools. Stored on the board because
   * it is configuration, not a secret — any token for it lives in each user's
   * own settings under mcpTokens and never reaches Firestore.
   */
  toolServerUrl?: string;
  /** Bot-only: further MCP servers, when one is not enough. */
  toolServerUrls?: string[];
  /**
   * Bot-only: who created the bot. Attribution only — the reply is generated
   * by whoever @mentions the bot, on their key, so creating a bot never
   * exposes its author to other people's usage.
   */
  ownerId?: string;
  /** Bot-only: the agent profile this persona was cloned from, for credit. */
  sourceAgentId?: string;
  sourceAgentName?: string;
  /** Bot-only: reply when its name is @mentioned (always true for now). */
  respondsToMentions?: boolean;
  addedAt: number;
}

export interface Board {
  deleting?: boolean;
  id?: string;
  name: string;
  description?: string;
  ownerId: string;
  members: BoardMember[];
  /** Denormalized for cheap membership queries (Firestore array-contains). */
  memberIds: string[];
  /**
   * Ids of the 'bot' members, denormalized for the security rules: a member
   * may post as themselves or as one of these, and as nobody else. Missing on
   * boards from before it existed; see botIdsOf and syncBotIds.
   */
  botIds?: string[];
  createdAt: number;
  /**
   * When anything was last written anywhere in this board, and by whom.
   *
   * Denormalized so the board list can show an unread dot without opening a
   * listener on every channel of every board.
   */
  lastMessageAt?: number;
  lastMessageAuthorId?: string;
  /** Older messages are erased by the server; absent: nothing is (services/retentionCore). */
  retention?: { days: number, nextAt: number };
}

export interface BoardChannel {
  deleting?: boolean;
  id?: string;
  boardId: string;
  name: string;
  topic?: string;
  createdAt: number;
  /** Denormalized from the newest message, so unread is one field away. */
  lastMessageAt?: number;
  lastMessageAuthorId?: string;
}

/** Tokens one model request consumed, as the provider reported them. */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** In US dollars, when the provider says (OpenRouter does). */
  cost?: number;
  /** Of the completion: the model's hidden thinking, when it reports it. */
  reasoningTokens?: number;
  /** Of the prompt: read from the provider's cache, at a discount. */
  cachedTokens?: number;
  /** Model requests counted in. */
  requests?: number;
}

export interface DailySpend {
  requests: number;
  tokens: number;
  /** US dollars; absent on days before cost was recorded. */
  cost?: number;
}

/**
 * Private per-user tally of model usage, kept per calendar day at
 * users/{uid}/private/spend. A record, never a limit.
 */
export interface SpendState {
  days: Record<string, DailySpend>;
}

/**
 * Private per-user record of what has been seen, keyed by place id and holding
 * the moment it was last opened. Stored at users/{uid}/private/reads.
 */
export interface ReadState {
  channels: Record<string, number>;
  conversations: Record<string, number>;
  boards: Record<string, number>;
}

/** One command, program or file operation in a cloud sandbox, and what it printed. */
export interface TerminalEntry {
  kind: 'shell' | 'python' | 'javascript' | 'write_file' | 'read_file';
  /** The command, the code, or the file's path. */
  input: string;
  output: string;
  /** The sandbox refused or the command failed. */
  failed?: boolean;
}

export interface BoardMessage {
  id?: string;
  channelId: string;
  /** Denormalized from the channel so security rules need a single lookup. */
  boardId: string;
  authorId: string;
  /** As the sender typed it; shown from the board's roster where possible. */
  authorName: string;
  authorType: 'human' | 'agent';
  /** The account that wrote the message, checked by the rules. Absent on old messages. */
  postedBy?: string;
  /** Posted by the orchestrator of a task, on behalf of postedBy. */
  orchestrator?: boolean;
  /** The server's signature on a bot reply (services/botSignature). */
  sig?: string;
  /** A reply in a thread: the id of the message the thread hangs from. */
  threadId?: string;
  content: string;
  /** Names mentioned via @name, used to wake up agents. */
  mentions: string[];
  /** Files stored in R2 behind the worker; see services/attachments.ts. */
  attachments?: MessageAttachment[];
  /** New papers a watch found (services/paperWatchCore), listed under the message. */
  papers?: import('./services/paperWatchCore').FoundPaper[];
  /** Agent-only: model that produced the message. */
  modelName?: string;
  /** Agent-only: MCP tools the bot called while composing this reply. */
  toolsUsed?: string[];
  /**
   * What ran in a cloud sandbox for this message — a bot's sandbox calls, or
   * a person's /sh, /py, /js or ▶ — shown as a terminal (services/terminal.ts).
   */
  terminal?: TerminalEntry[];
  /**
   * Agent-only: tokens this reply consumed, from the mentioner's key.
   * Shown on the message so the cost sits where it was incurred.
   */
  tokensUsed?: number;
  /** Where tokensUsed went (services/usage), shown on hover. */
  tokenDetail?: { prompt: number, completion: number, reasoning?: number, cached?: number, requests?: number };
  /** Bot-only: what the reply cost in US dollars, when the provider said. */
  costUsd?: number;
  /**
   * True for messages produced by an agent run (client or Cloud Function).
   * Loop guard: a bot reply must never wake another bot. Author type can't
   * serve this role — human users may be registered as 'agent' accounts.
   */
  isAgentReply?: boolean;
  /** Set while an agent reply is being generated. */
  isPending?: boolean;
  forwardedFrom?: ForwardOrigin;
  timestamp: number;
}

// --- Direct messages ------------------------------------------------------

export interface ConversationParticipant {
  id: string;
  name: string;
}

export interface Conversation {
  id?: string;
  participants: ConversationParticipant[];
  /** Denormalized ids so a member can query their own threads. */
  participantIds: string[];
  /**
   * Participants who removed the thread from their own list.
   *
   * A conversation belongs to two people, so one deleting it must not destroy
   * the other's copy. Once both are here the whole thing is purged.
   */
  deletedFor?: string[];
  /** Preview for the conversation list, avoiding a read per thread. */
  lastMessage?: {
    content: string;
    authorId: string;
    timestamp: number;
  };
  createdAt: number;
  updatedAt: number;
}

export interface DirectMessage {
  id?: string;
  conversationId: string;
  authorId: string;
  authorName: string;
  content: string;
  attachments?: MessageAttachment[];
  forwardedFrom?: ForwardOrigin;
  timestamp: number;
  /** Set when the author edits, so the change is visible rather than silent. */
  editedAt?: number;
  /**
   * Soft delete. The document stays so the thread keeps its shape and the
   * other participant sees that something was removed rather than finding a
   * gap in a conversation they had already read.
   */
  deletedAt?: number;
}

export interface SavedSession {
  id: string;
  timestamp: number;
  title: string;
  thoughtCount: number;
  thoughts: Thought[];
}

export interface SimulationState {
  isActive: boolean;
  thoughts: Thought[];
  error: string | null;
}