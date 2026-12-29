import type { McpClient } from '../mcp';
import { BoardMessage } from '../../types';
import { ChannelSummary, MemoryNote } from '../memoryCore';
import { KnowledgeChunk } from '../knowledgeCore';
import type { BoardResearch } from '../researchCore';

/**
 * Everything the agent runtime needs from storage.
 *
 * The runtime — a bot's turn, memory upkeep, an orchestrated task — runs in
 * two places: the browser, through the Firestore web SDK, and the Cloudflare
 * worker for tasks that must outlive a tab, through Firestore's REST API as
 * the user who started them. Both implement this, so there is one copy of
 * the logic and the security rules apply the same way to both.
 */
export interface AgentStore {
    getSummary(boardId: string, channelId: string): Promise<ChannelSummary>;
    /**
     * Writes a new summary only if the stored one still covers
     * `expectedCoveredUntil`; false when someone else compacted first.
     */
    replaceSummary(boardId: string, channelId: string, expectedCoveredUntil: number, next: ChannelSummary): Promise<boolean>;
    /** Messages newer than `since`, oldest first, at most the newest `count`. */
    getMessagesSince(boardId: string, channelId: string, since: number, count: number): Promise<BoardMessage[]>;
    postMessage(message: Omit<BoardMessage, 'id' | 'timestamp' | 'mentions' | 'postedBy'>): Promise<void>;
    loadNotes(boardId: string): Promise<MemoryNote[]>;
    addNote(boardId: string, note: Omit<MemoryNote, 'id' | 'createdAt'>): Promise<void>;
    setNoteEmbedding(boardId: string, noteId: string, embedding: string, model: string): Promise<void>;
    /** The board's knowledge base passages (services/knowledgeCore); absent: none. */
    loadKnowledge?(boardId: string): Promise<KnowledgeChunk[]>;
    setChunkEmbedding?(boardId: string, chunkId: string, embedding: string, model: string): Promise<void>;
    /**
     * The board's library of papers and its decisions; absent: the tool for
     * them is not offered. `latest` reads only the newest, for a turn's context.
     */
    loadResearch?(boardId: string, latest?: { papers: number, decisions: number }): Promise<BoardResearch>;
    /** Tool servers, reached as this run's own user. One client per run. */
    readonly mcp: McpClient;
    /** A board attachment's contents as text, read with the user's own access. */
    readAttachment?(key: string): Promise<string>;
    /**
     * Whether a message in a bot's name really came from the server (its
     * signature checks out; services/botSignature). Absent: everything is
     * believed, as before signatures existed.
     */
    isAuthentic?(message: BoardMessage): Promise<boolean>;
    /** A board image attachment as a data: URL, for models that see pictures. */
    readAttachmentDataUrl?(key: string, contentType: string): Promise<string>;
    /**
     * Whom the runtime acts for (a uid). Tool sessions are cached per scope,
     * so users sharing one worker never share a session, even on servers that
     * take no token.
     */
    scope?: string;
}
