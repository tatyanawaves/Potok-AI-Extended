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

export const searchResearch = (query: string, { papers, decisions }: BoardResearch): string => {
    const found = best(query, [...papers].sort((a, b) => b.createdAt - a.createdAt),
        p => [p.title, ...p.authors, p.venue, p.year, p.doi, p.note, p.abstract].join(' '), 6);
    const made = best(query, byEntry(decisions).map(versions => versions[0]), d => FIELDS.map(f => d[f]).join(' '), 5);
    return [
        ...found.map(p => [
            `- Paper: ${p.title} (${[p.authors.slice(0, 3).join('; '), p.venue, p.year].filter(Boolean).join(', ')})${p.doi ? ` https://doi.org/${p.doi}` : ''}`,
            ...(p.note ? [`  The team's note: ${clip(p.note, 500)}`] : []), ...(p.abstract ? [`  Abstract: ${clip(p.abstract, 700)}`] : [])
        ].join('\n')),
        ...made.map(d => [
            `- Decision${d.withdrawn ? ' (WITHDRAWN)' : ''}, version ${d.version}, ${new Date(d.at).toISOString().slice(0, 10)}, ${d.byName}: ${clip(d.decision, 700)}`,
            ...FIELDS.slice(1).filter(f => d[f]).map(f => `  ${f}: ${clip(d[f], 400)}`)
        ].join('\n'))
    ].join('\n') || `Nothing matches in the library (papers: ${papers.length}) or the decision log (entries: ${byEntry(decisions).length}).`;
};
