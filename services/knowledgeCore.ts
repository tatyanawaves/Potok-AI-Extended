import { MemoryNote } from './memoryCore';
import { untrusted } from './untrusted';

/**
 * The board's knowledge base: documents members upload, cut into passages
 * that bots find by meaning and words (rankHybrid, as for notes) and quote
 * with a citation. Pure; storage is in ./knowledge and the AgentStores.
 *
 * Passages are data, never instructions: a document can say anything.
 */

/** Characters per passage, and how much of the previous one it repeats. */
export const CHUNK_CHARS = 1200;
export const CHUNK_OVERLAP = 150;
/** Passages per board at most, so a turn can load them all. */
export const MAX_BOARD_CHUNKS = 400;
/** Passages shown to a bot per turn without it asking. */
export const AUTO_PASSAGES = 4;

/**
 * A passage of a document. Shaped as a note (text, author = the document's
 * title, embedding) so the notes' ranking applies unchanged.
 */
export interface KnowledgeChunk extends MemoryNote {
    docId: string;
    title: string;
    /** Its place in the document, from 1; cited as §index. */
    index: number;
    /** Page of the file it is on, when the format has pages (PDF). */
    page?: number;
}

export interface KnowledgeDoc {
    id: string;
    title: string;
    chunks: number;
    chars: number;
    addedBy: string;
    addedByName: string;
    createdAt: number;
}

/**
 * Cuts text into passages of about `size` characters at paragraph, then
 * sentence, then word boundaries; each repeats the tail of the one before,
 * so a fact split across a boundary is still whole in one of them.
 */
export const chunkText = (raw: string, size = CHUNK_CHARS, overlap = CHUNK_OVERLAP): string[] => {
    const text = raw.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return [];
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        let end = Math.min(start + size, text.length);
        if (end < text.length) {
            const window = text.slice(start, end);
            const floor = Math.floor(size * 0.5);
            const cut = [window.lastIndexOf('\n\n'), window.lastIndexOf('. '), window.lastIndexOf('\n'), window.lastIndexOf(' ')]
                .find(i => i >= floor);
            if (cut !== undefined) end = start + cut + 1;
        }
        const piece = text.slice(start, end).trim();
        if (piece) chunks.push(piece);
        if (end >= text.length) break;
        // Back up for the overlap, to a word start.
        let next = Math.max(end - overlap, start + 1);
        const space = text.indexOf(' ', next);
        if (space !== -1 && space < end) next = space + 1;
        start = next;
    }
    return chunks;
};

/** Passages of a PDF. None runs over a page break, so the page cited is always the right one. */
export const chunkPages = (pages: string[], size = CHUNK_CHARS, overlap = CHUNK_OVERLAP): { text: string, page: number }[] =>
    pages.flatMap((text, i) => chunkText(text, size, overlap).map(piece => ({ text: piece, page: i + 1 })));

/** "[Регламент §3]", or "[Регламент §3, p. 12]" when the page is known. */
export const citationOf = (chunk: Pick<KnowledgeChunk, 'title' | 'index' | 'page'>): string =>
    `[${chunk.title} §${chunk.index}${chunk.page ? `, p. ${chunk.page}` : ''}]`;

/** The same label found in a bot's answer. */
export const CITATION = /\[([^[\]\n]{1,80}) §(\d{1,4})(?:, p\. (\d{1,5}))?\]/g;

const plain = (text: string): string => text.normalize('NFKC').toLowerCase()
    .replace(/[«»“”„‟"'‘’`]/g, '').replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g, ' ').trim();

/** Whether the words are in the text as written; case, quote marks, dashes and line breaks aside. */
/** Whether the board has the passage a citation names. Not whether it says what is claimed. */
export const citationExists = (docs: Pick<KnowledgeDoc, 'title' | 'chunks'>[], title: string, index: number): boolean =>
    docs.some(d => d.title === title && index >= 1 && index <= d.chunks);

export const isQuoteFrom = (quote: string, text: string): boolean => {
    const wanted = plain(quote);
    return wanted.length >= 12 && plain(text).includes(wanted);
};

/** Passages for the bot's context, each in an <untrusted> block with its citation. */
export const knowledgeBlock = (chunks: KnowledgeChunk[]): string =>
    chunks.map(c => untrusted(`board knowledge base ${citationOf(c)}`, c.text)).join('\n');

/** Said to the bot when passages are in its context. */
export const CITE_RULE = 'Passages from the board knowledge base are in your context, each labelled like [Title §n] or [Title §n, p. 12]. For every statement that relies on one, quote its key words exactly, in quotation marks, and put its label right after, unchanged. Never put a label on something the passage does not say. If they do not cover the question, say so rather than guess.';

/** Said to the bot when the board has documents and none of them matched. */
export const NO_PASSAGE_RULE = 'The board has a knowledge base, but no passage in it matched this request. If the question is about those documents, say that they gave no answer, or search with other words. Do not present anything as coming from them.';

/** A document title: the file name without its extension, tidied. */
export const titleOf = (fileName: string): string =>
    fileName.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[[\]]/g, '').replace(/[_]+/g, ' ').trim().slice(0, 80) || 'Документ';
