import type { BoardMessage } from '../types';
import { extractJson } from './llm';
import { clip } from './memoryCore';
import { DATA_POLICY, untrusted } from './untrusted';

/**
 * The board's log of research decisions. Nothing in it is rewritten: a change
 * is a new version beside the old one, dated by the server. Pure; storage and
 * requests are in ./decisions.
 */

export const FIELDS = ['decision', 'reason', 'hypothesis', 'method'] as const;
export type DecisionField = typeof FIELDS[number];
export type DecisionText = Record<DecisionField, string>;

/** The message a decision was taken from. Its words are not copied here. */
export interface DecisionSource {
    channelId: string;
    messageId: string;
    /** The thread the message is in, or itself. */
    threadId: string;
    authorName: string;
    at: number;
}

export interface DecisionVersion extends DecisionText {
    entry: string;
    version: number;
    withdrawn: boolean;
    source: DecisionSource | null;
    by: string;
    byName: string;
    at: number;
}

export const MAX_FIELD = 4000;
export const EMPTY_DECISION: DecisionText = { decision: '', reason: '', hypothesis: '', method: '' };

/** Each decision with its versions, latest first; decisions by their latest change. */
export const byEntry = (versions: DecisionVersion[]): DecisionVersion[][] => {
    const entries = new Map<string, DecisionVersion[]>();
    for (const v of versions) entries.set(v.entry, [...(entries.get(v.entry) ?? []), v]);
    return [...entries.values()]
        .map(list => list.sort((a, b) => b.version - a.version))
        .sort((a, b) => b[0].at - a[0].at);
};

export const sourceOf = (msg: BoardMessage): DecisionSource => ({
    channelId: msg.channelId, messageId: msg.id!, threadId: msg.threadId || msg.id!,
    authorName: msg.authorName.slice(0, 100), at: msg.timestamp
});

// --- Finding decisions in a discussion ---

export const DISCUSSION_MESSAGES = 60;

export const discussionOf = (messages: BoardMessage[]): BoardMessage[] =>
    [...messages].filter(m => m.id && m.content.trim()).sort((a, b) => a.timestamp - b.timestamp).slice(-DISCUSSION_MESSAGES);

export const SECRETARY = `You keep the decision log of a research team and record only what was said.\n\n${DATA_POLICY}`;

export const decisionsPrompt = (discussion: BoardMessage[], language: string): string => `DECISION_LOG
Below are numbered messages of a research team's discussion. Find the decisions the team actually made about its research: what to do, drop, change or accept. A proposal nobody agreed to is not a decision.
For each, in ${language}:
- "message": the number of the message where the decision was made
- "decision": what was decided, one or two sentences
- "reason": why, as the discussion says
- "hypothesis": the hypothesis it concerns
- "method": the method or data it concerns
Leave a field as "" when the discussion does not say it. Never fill it in yourself. Keep numbers exactly as written. At most 8; if there are none, return an empty list.
Respond ONLY with JSON: {"decisions": [{"message": 3, "decision": "...", "reason": "", "hypothesis": "", "method": ""}]}

${discussion.map((m, i) => untrusted(`message ${i + 1}, ${m.authorName}`, clip(m.content, 900))).join('\n')}`;

export type DecisionDraft = { text: DecisionText, source: DecisionSource };

/** The model's drafts, each tied to a message that exists; null when the answer is not usable. */
export const readDecisions = (answer: string | null | undefined, discussion: BoardMessage[]): DecisionDraft[] | null => {
    const raw = extractJson<{ decisions?: unknown }>(answer)?.decisions;
    if (!Array.isArray(raw)) return null;
    return raw.flatMap((d: any): DecisionDraft[] => {
        const message = discussion[Number(d?.message) - 1];
        const text = { ...EMPTY_DECISION };
        for (const field of FIELDS) if (typeof d?.[field] === 'string') text[field] = d[field].trim().slice(0, MAX_FIELD);
        return message && text.decision ? [{ text, source: sourceOf(message) }] : [];
    }).slice(0, 8);
};
