import { agreementOf, csvOf, finalOf, NONE, type Agreement, type Labeling } from './labelingCore';
import { titleKey, type PaperData } from './papersCore';

/**
 * Screening papers for a review. Each stage is a blind labelling (see
 * ./labelingCore) with a `screen` field: first by title and abstract, then by
 * full text what was left. A third person, when there is one, settles
 * disagreements. The numbers go into a PRISMA 2020 flow diagram. Pure.
 */

export interface Screen {
    stage: 1 | 2;
    /** Who settles disagreements; '' when the two do it together. */
    judge: string;
    judgeName: string;
    /** Where the records came from, before duplicates were removed. */
    sources: { name: string, count: number }[];
    duplicates: number;
    /** Reasons to exclude a full text, fixed when the review begins. */
    reasons: string[];
}
export type ScreenSet = Labeling & { screen: Screen };
export const isScreen = (set: Labeling): set is ScreenSet => Boolean(set.screen);

/** Categories of both stages; at the second, the reasons follow. */
export const INCLUDE = 0;
export const NO_TEXT = 1;
export const MAX_RECORDS = 2000;
/** One write to Firestore holds 10 MiB. */
export const MAX_RECORDS_BYTES = 8_000_000;
export const MAX_REASONS = 8;
export const MAX_SOURCES = 20;

/** One list out of several, each paper once. A later copy fills in what the first one lacks. */
export const mergeRecords = (sources: PaperData[][]): { records: PaperData[], duplicates: number } => {
    const records: PaperData[] = [];
    const byDoi = new Map<string, PaperData>(), byTitle = new Map<string, PaperData[]>();
    let duplicates = 0;
    for (const paper of sources.flat()) {
        const key = titleKey(paper.title);
        // The same test as papersCore's samePaper, without comparing every pair.
        const same = (paper.doi && byDoi.get(paper.doi)) || (byTitle.get(key) ?? []).find(p =>
            !(p.doi && paper.doi) && (!p.year || !paper.year || p.year === paper.year));
        if (same) {
            duplicates++;
            for (const field of ['abstract', 'doi', 'year', 'venue', 'url'] as const) {
                if (same[field] === undefined && paper[field] !== undefined) Object.assign(same, { [field]: paper[field] });
            }
            if (!same.authors.length) same.authors = paper.authors;
            if (same.doi) byDoi.set(same.doi, same);
            continue;
        }
        const record = { ...paper, authors: paper.authors.slice(0, 10), ...(paper.abstract ? { abstract: paper.abstract.slice(0, 3000) } : {}) };
        records.push(record);
        if (record.doi) byDoi.set(record.doi, record);
        if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), record]);
    }
    return { records, duplicates };
};

/** Splits what does not fit one Firestore document. */
export const inParts = <T>(items: T[], maxBytes = 700_000): T[][] => {
    const parts: T[][] = [[]];
    let bytes = 0;
    for (const item of items) {
        const size = new TextEncoder().encode(JSON.stringify(item)).length + 50;
        if (bytes + size > maxBytes && parts[parts.length - 1].length) { parts.push([]); bytes = 0; }
        parts[parts.length - 1].push(item);
        bytes += size;
    }
    return parts;
};

/** The parts of a set's content in their order: items, items1, … items10. */
export const joinParts = (parts: { id: string, items: unknown[] }[]): any[] =>
    [...parts].sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5))).flatMap(p => p.items);

export interface StageResult {
    /** The outcome for each record: a category, or NONE while it is not settled. */
    finals: number[];
    unsettled: number;
    /** On the question that matters: include or not. */
    agreement: Agreement;
}

export const resultOf = (first: number[], second: number[], settled: Record<string, number>): StageResult => {
    const finals = first.map((_, i) => finalOf(i, first, second, settled));
    const inOrOut = (labels: number[]) => labels.map(c => c === INCLUDE ? 0 : 1);
    return { finals, unsettled: finals.filter(c => c === NONE).length, agreement: agreementOf(inOrOut(first), inOrOut(second), 2) };
};

// --- PRISMA ---

/** null: not known yet. */
export interface Flow {
    sources: Screen['sources'];
    duplicates: number;
    screened: number;
    excluded: number | null;
    sought: number | null;
    noText: number | null;
    assessed: number | null;
    reasons: { name: string, count: number }[] | null;
    included: number | null;
    /** Studies the included papers describe, when someone has said it. */
    studies?: number;
}

/** A stage counts once every record in it is settled. */
export const flowOf = (set: ScreenSet, first: StageResult | null, second: StageResult | null): Flow => {
    const one = first && !first.unsettled ? first.finals : null;
    const two = second && !second.unsettled ? second.finals : null;
    const count = (finals: number[], c: number) => finals.filter(x => x === c).length;
    const sought = one && count(one, INCLUDE);
    const noText = two && count(two, NO_TEXT);
    return {
        sources: set.screen.sources, duplicates: set.screen.duplicates, screened: set.count,
        excluded: one && one.length - sought!, sought, noText,
        assessed: two && two.length - noText!,
        reasons: two && set.screen.reasons.map((name, i) => ({ name, count: count(two, i + 2) })),
        included: two ? count(two, INCLUDE) : sought === 0 ? 0 : null
    };
};

export type FlowWords = Record<'identified' | 'removed' | 'duplicates' | 'screened' | 'excluded' | 'sought' | 'noText' | 'assessed' | 'excludedText' | 'included' | 'studies', string>;

const wrap = (text: string, width: number): string[] => {
    const lines = [''];
    for (const word of text.split(/\s+/).flatMap(w => w.match(new RegExp(`.{1,${width}}`, 'gu')) ?? [])) {
        const last = lines[lines.length - 1];
        if (last && last.length + word.length + 1 > width) lines.push(word);
        else lines[lines.length - 1] = last ? `${last} ${word}` : word;
    }
    return lines;
};
const escape = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** The flow diagram as a picture that stands on its own. */
export const prismaSvg = (flow: Flow, words: FlowWords): string => {
    const line = (label: string, n: number | null) => `${label}: ${n ?? '…'}`;
    const total = flow.sources.reduce((sum, s) => sum + s.count, 0);
    const rows: [string[], string[] | null][] = [
        [[line(words.identified, total), ...flow.sources.map(s => `– ${line(s.name, s.count)}`)], [words.removed, `– ${line(words.duplicates, flow.duplicates)}`]],
        [[line(words.screened, flow.screened)], [line(words.excluded, flow.excluded)]],
        [[line(words.sought, flow.sought)], [line(words.noText, flow.noText)]],
        [[line(words.assessed, flow.assessed)], [line(words.excludedText, flow.reasons && flow.reasons.reduce((sum, r) => sum + r.count, 0)),
            ...(flow.reasons ?? []).filter(r => r.count).map(r => `– ${line(r.name, r.count)}`)]],
        [[...(flow.studies === undefined ? [] : [line(words.studies, flow.studies)]), line(words.included, flow.included)], null]
    ];
    const LEFT = 20, RIGHT = 410, WIDTH = 330, STEP = 18, PAD = 12, GAP = 34;
    const box = (x: number, y: number, h: number, lines: string[]) =>
        `<rect x="${x}" y="${y}" width="${WIDTH}" height="${h}" fill="#fff" stroke="#222"/>`
        + lines.map((l, i) => `<text x="${x + PAD}" y="${y + PAD + 13 + i * STEP}">${escape(l)}</text>`).join('');
    const arrow = (x1: number, y1: number, x2: number, y2: number) =>
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#222" marker-end="url(#a)"/>`;
    let y = 20, body = '';
    rows.forEach(([left, right], i) => {
        const [l, r] = [left, right ?? []].map(lines => lines.flatMap(text => wrap(text, 42)));
        const h = Math.max(l.length, r.length) * STEP + PAD * 2 - 4;
        body += box(LEFT, y, h, l);
        if (right) body += box(RIGHT, y, h, r) + arrow(LEFT + WIDTH, y + h / 2, RIGHT - 2, y + h / 2);
        if (i < rows.length - 1) body += arrow(LEFT + WIDTH / 2, y + h, LEFT + WIDTH / 2, y + h + GAP - 2);
        y += h + GAP;
    });
    const height = y - GAP + 20;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${height}" width="760" height="${height}" font-family="Arial, sans-serif" font-size="13" fill="#111">`
        + '<defs><marker id="a" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" fill="#222"/></marker></defs>'
        + `<rect width="760" height="${height}" fill="#fff"/>${body}</svg>`;
};

/** One row per record of a stage: what it is, both decisions, the outcome. */
export const screenCsv = (set: Labeling, papers: PaperData[], first: number[], second: number[], settled: Record<string, number>): string =>
    csvOf([['n', 'title', 'authors', 'year', 'venue', 'doi', ...set.raterNames, 'final'], ...papers.map((p, i) => [
        i + 1, p.title, p.authors.join('; '), p.year ?? '', p.venue ?? '', p.doi ?? '',
        ...[first[i], second[i], finalOf(i, first, second, settled)].map(c => set.categories[c] ?? '')
    ])]);
