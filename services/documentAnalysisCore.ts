import { KnowledgeChunk, isQuoteFrom } from './knowledgeCore';
import { extractJson } from './llm';
import { DATA_POLICY, untrusted } from './untrusted';

/**
 * A structured reading of one document from the board's knowledge base,
 * seen only by the board. Pure; storage and requests are in ./documentAnalysis.
 *
 * Every finding names the passages it rests on, and one that names none that
 * exist is dropped: a reader must be able to check each line against the text.
 */

export const FINDING_KINDS = ['claim', 'method', 'result', 'limitation', 'question'] as const;
export type FindingKind = typeof FINDING_KINDS[number];

export interface Finding {
    kind: FindingKind;
    text: string;
    /** Passages it rests on, as in [Title §n]. */
    refs: number[];
    /** Words of the text it rests on, found there; absent when the model's quote was not. */
    quote?: string;
    /** Where the quote is: a passage and, in a PDF, its page. */
    quoteRef?: number;
    page?: number;
}

export interface DocumentAnalysis {
    docId: string;
    title: string;
    summary: string;
    findings: Finding[];
    /** Passages read, of all there are: a failed part is not hidden. */
    read: number;
    total: number;
    model: string;
    createdBy: string;
    createdByName: string;
    createdAt: number;
}

/** Passages per request; about 6 thousand tokens. */
export const PASSAGES_PER_PART = 16;
export const MAX_FINDINGS = 80;

export const partsOf = (chunks: KnowledgeChunk[], size = PASSAGES_PER_PART): KnowledgeChunk[][] => {
    const ordered = [...chunks].sort((a, b) => a.index - b.index);
    const parts: KnowledgeChunk[][] = [];
    for (let i = 0; i < ordered.length; i += size) parts.push(ordered.slice(i, i + size));
    return parts;
};

/** Requests a document takes: one per part, and one to join the summaries. */
export const requestsFor = (passages: number): number => {
    const parts = Math.ceil(passages / PASSAGES_PER_PART);
    return parts > 1 ? parts + 1 : parts;
};

export const ANALYST = `You read research documents carefully and report only what they say.\n\n${DATA_POLICY}`;

export const partPrompt = (part: KnowledgeChunk[], language: string): string => `DOCUMENT_ANALYSIS
Below are numbered passages of one document. Report what they say, in ${language}.
- "summary": 2-4 sentences on what these passages are about.
- "findings": up to 10 points, each with "kind" (${FINDING_KINDS.join(', ')}), "text" (one sentence), "refs" (numbers of the passages it rests on) and "quote" (5-30 words copied exactly from one of those passages, in its own language, that prove the point).
Use only the passages. Keep numbers exactly as written. "question" is for something the text leaves unclear or unsupported. If there is nothing to report, return an empty list.
Respond ONLY with JSON: {"summary": "...", "findings": [{"kind": "result", "text": "...", "refs": [3], "quote": "..."}]}

${part.map(c => untrusted(`passage ${c.index}`, c.text)).join('\n')}`;

export const joinPrompt = (summaries: string[], language: string): string => `DOCUMENT_SUMMARY
These are summaries of consecutive parts of one document. Join them into one summary of 4-6 sentences, in ${language}, adding nothing of your own.
Respond ONLY with JSON: {"summary": "..."}

${summaries.map((s, i) => untrusted(`part ${i + 1}`, s)).join('\n')}`;

export const readSummary = (answer: string | null | undefined): string | null => {
    const summary = extractJson<{ summary?: unknown }>(answer)?.summary;
    return typeof summary === 'string' && summary.trim() ? summary.trim().slice(0, 4000) : null;
};

/** The model's answer for one part; null when it is not usable. */
export const readPart = (answer: string | null | undefined, part: KnowledgeChunk[]): { summary: string, findings: Finding[] } | null => {
    const summary = readSummary(answer);
    if (!summary) return null;
    const raw = extractJson<{ findings?: unknown }>(answer)?.findings;
    const known = new Set(part.map(c => c.index));
    const findings = (Array.isArray(raw) ? raw : []).flatMap((f: any): Finding[] => {
        const text = typeof f?.text === 'string' ? f.text.trim().slice(0, 600) : '';
        const refs = [...new Set((Array.isArray(f?.refs) ? f.refs : []).map(Number))]
            .filter((n): n is number => known.has(n as number)).sort((a, b) => a - b).slice(0, 8);
        if (!text || !refs.length) return [];
        const finding: Finding = { kind: FINDING_KINDS.includes(f.kind) ? f.kind : 'claim', text, refs };
        const quote = typeof f.quote === 'string' ? f.quote.trim().slice(0, 400) : '';
        // The passages it named first, then the rest: models misnumber.
        const home = [...part].sort((a, b) => Number(refs.includes(b.index)) - Number(refs.includes(a.index)))
            .find(c => isQuoteFrom(quote, c.text));
        if (!home) return [finding];
        return [{
            ...finding, quote, quoteRef: home.index, ...(home.page ? { page: home.page } : {}),
            refs: refs.includes(home.index) ? refs : [home.index, ...refs]
        }];
    });
    return { summary, findings };
};
