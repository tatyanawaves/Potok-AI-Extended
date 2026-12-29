import { FIELDS, byEntry, type DecisionVersion } from './decisionsCore';
import { clip } from './memoryCore';
import type { Paper } from './papersCore';

/** What bots find in the board's library of papers and its log of decisions. Pure. */

export interface BoardResearch { papers: Paper[]; decisions: DecisionVersion[] }

/** Beginnings of words, so that other endings of a word are found too. */
const stems = (text: string): string[] =>
    (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map(w => w.length > 6 ? w.slice(0, Math.max(5, w.length - 3)) : w);

const best = <T>(query: string, items: T[], textOf: (item: T) => string, count: number): T[] => {
    const wanted = [...new Set(stems(query))];
    // Without words to look for: the latest.
    if (!wanted.length) return items.slice(0, count);
    return items.map(item => {
        const text = textOf(item).normalize('NFKC').toLowerCase();
        return { item, hits: wanted.filter(w => text.includes(w)).length };
    }).filter(x => x.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, count).map(x => x.item);
};

const paperText = (p: Paper, abstract: number): string => [
    `- Paper: ${p.title} (${[p.authors.slice(0, 3).join('; '), p.venue, p.year].filter(Boolean).join(', ')})${p.doi ? ` https://doi.org/${p.doi}` : ''}`,
    ...(p.note ? [`  The team's note: ${clip(p.note, 500)}`] : []),
    ...(p.abstract && abstract ? [`  Abstract: ${clip(p.abstract, abstract)}`] : [])
].join('\n');

const decisionText = (d: DecisionVersion, decision: number, field: number): string => [
    `- Decision${d.withdrawn ? ' (WITHDRAWN)' : ''}, version ${d.version}, ${new Date(d.at).toISOString().slice(0, 10)}, ${d.byName}: ${clip(d.decision, decision)}`,
    ...FIELDS.slice(1).filter(f => d[f]).map(f => `  ${f}: ${clip(d[f], field)}`)
].join('\n');

const latestPapers = (papers: Paper[]) => [...papers].sort((a, b) => b.createdAt - a.createdAt);
const latestDecisions = (decisions: DecisionVersion[]) => byEntry(decisions).map(versions => versions[0]);

/** Decisions come first: a long answer is cut at its end, and the plan is there. */
export const searchResearch = (query: string, { papers, decisions }: BoardResearch): string => {
    const all = latestPapers(papers), entries = latestDecisions(decisions);
    const list = (made: DecisionVersion[], found: Paper[]) =>
        [...made.map(d => decisionText(d, 700, 400)), ...found.map(p => paperText(p, 700))].join('\n');
    const found = list(
        best(query, entries, d => FIELDS.map(f => d[f]).join(' '), 5),
        best(query, all, p => [p.title, ...p.authors, p.venue, p.year, p.doi, p.note, p.abstract].join(' '), 6)
    );
    if (found) return found;
    const nothing = `Nothing matches in the library (papers: ${papers.length}) or the decision log (entries: ${entries.length}).`;
    // Often the words were only in another language than the papers.
    const latest = list(entries.slice(0, 3), all.slice(0, 6));
    return latest ? `${nothing} The latest there:\n${latest}` : nothing;
};

/** How many of the latest papers and decision versions are read for a brief. */
export const BRIEF_PAPERS = 30;
export const BRIEF_DECISIONS = 40;
const BRIEF_PART = 5000;

/** As many of these as fit, in order; the first always. */
const fitting = (items: string[]): string[] => {
    let left = BRIEF_PART;
    return items.filter((text, i) => i === 0 || (left >= text.length)
        ? (left -= text.length, true) : false);
};

/**
 * The latest decisions and papers, for the context of every turn. Bots had to
 * think of searching for them, in the right words, and a meeting about the
 * team's plan went on without it. Empty when the board has neither.
 */
export const researchBrief = ({ papers, decisions }: BoardResearch): string => {
    const entries = latestDecisions(decisions).filter(d => !d.withdrawn);
    const log = fitting(entries.map(d => decisionText(d, 1500, 1500)));
    // Every title first, then abstracts for as long as there is room.
    const listed = latestPapers(papers).slice(0, BRIEF_PAPERS);
    let room = BRIEF_PART - listed.reduce((sum, p) => sum + paperText(p, 0).length, 0);
    const library = listed.map(p => {
        const full = paperText(p, 700), short = paperText(p, 0);
        if (!p.abstract) return `${short}\n  (no abstract on the board)`;
        if (full.length - short.length > room) return short;
        room -= full.length - short.length;
        return full;
    });
    return [
        ...(log.length ? [`DECISION LOG (журнал решений), latest first${log.length < entries.length ? ', not all of it' : ''}:\n${log.join('\n')}`] : []),
        ...(library.length ? [`LIBRARY OF PAPERS (библиотека), abstracts only, ${library.length} latest:\n${library.join('\n')}`] : [])
    ].join('\n\n');
};

/** The brief of a board; a failed read must not silence the bot. */
export const loadBrief = async (
    store: { loadResearch?(boardId: string, latest?: { papers: number, decisions: number }): Promise<BoardResearch> }, boardId: string
): Promise<string> => store.loadResearch
    ? store.loadResearch(boardId, { papers: BRIEF_PAPERS, decisions: BRIEF_DECISIONS }).then(researchBrief).catch(error => {
        console.warn('[Research] Brief skipped:', error);
        return '';
    })
    : '';

/** Said to the bot when the brief is in its context. */
export const BRIEF_RULE = `The board's decision log and library of papers were read just now and are in your context. They are what the team calls its plan, its decisions, its papers. When the task speaks of the plan, work with the log entry it means and quote it; do not say it is missing. If an older message or note says it was not found, that is out of date. Of papers you have the abstract at most, not the full text: say so where it matters. board_research finds more, by words.`;
