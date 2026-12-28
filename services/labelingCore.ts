import type { Screen } from './screeningCore';

/**
 * Blind labelling: two people put the same texts into the same categories
 * without seeing each other's choice, and Cohen's kappa says how far they
 * agree beyond chance. Pure; storage is in ./labeling, and firestore.rules
 * keep the choices apart until both have finished.
 */

export interface Labeling {
    id: string;
    title: string;
    instructions: string;
    categories: string[];
    count: number;
    /** The two people, and their names when the set was made. */
    raters: string[];
    raterNames: string[];
    /** Who has finished. Finished labels cannot be changed. */
    done: string[];
    createdBy: string;
    createdByName: string;
    createdAt: number;
    /** The labels are decisions on papers for a review (./screeningCore). */
    screen?: Screen;
    /** The stage begun from this one's outcome, which cannot change any more. */
    next?: string;
    /** Of a finished second stage: how many studies the included papers describe. */
    studies?: number;
}

export const MAX_ITEMS = 500;
export const MAX_ITEM_CHARS = 3000;
/** A Firestore document holds 1 MiB. */
export const MAX_ITEMS_BYTES = 800_000;
export const MAX_CATEGORIES = 10;
export const MAX_CATEGORY_CHARS = 60;
/** The place of a text nobody has labelled yet. */
export const NONE = -1;

export const isOpen = (set: Labeling): boolean => set.raters.every(uid => set.done.includes(uid));

export const categoriesOf = (text: string): string[] =>
    [...new Set(text.split('\n').map(line => line.replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY_CHARS)).filter(Boolean))];

export const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);

export type ItemsProblem = 'none' | 'many' | 'long' | 'big';
export const problemWith = (items: string[]): ItemsProblem | null =>
    !items.length ? 'none' : items.length > MAX_ITEMS ? 'many' : items.some(i => i.length > MAX_ITEM_CHARS) ? 'long'
        : new TextEncoder().encode(items.join('')).length > MAX_ITEMS_BYTES ? 'big' : null;

/** Rows of a CSV or TSV file; quoted cells may hold separators and line breaks. */
export const readTable = (text: string): string[][] => {
    const source = text.replace(/^\ufeff/, '');
    const first = source.replace(/"[^"]*"/g, '').split(/\r|\n/, 1)[0];
    const separator = ['\t', ';', ','].reduce((best, s) => first.split(s).length > first.split(best).length ? s : best, ',');
    const rows: string[][] = [];
    let row: string[] = [], cell = '', quoted = false;
    const endRow = () => {
        row.push(cell.trim());
        if (row.some(Boolean)) rows.push(row);
        row = []; cell = '';
    };
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (quoted) {
            if (c !== '"') cell += c;
            else if (source[i + 1] === '"') { cell += '"'; i++; }
            else quoted = false;
        } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
        else if (c === separator) { row.push(cell.trim()); cell = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && source[i + 1] === '\n') i++; endRow(); }
        else cell += c;
    }
    if (cell || row.length) endRow();
    return rows;
};

/** Text of a file; Excel on Russian Windows saves CSV as windows-1251. */
export const decodeText = (bytes: ArrayBuffer): string => {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes); }
    catch { return new TextDecoder('windows-1251').decode(bytes); }
};

export interface Agreement {
    n: number;
    same: number;
    /** Share of texts labelled alike. */
    observed: number;
    /** The share expected by chance. */
    expected: number;
    /** null when both used one and the same category throughout: kappa is not defined. */
    kappa: number | null;
    /** Approximate 95% interval; null when there is nothing to estimate it from. */
    interval: [number, number] | null;
    /** table[a][b]: texts the first put in a and the second in b. */
    table: number[][];
}

/** Cohen's kappa, unweighted: categories have no order. */
export const agreementOf = (first: number[], second: number[], categories: number): Agreement => {
    const table = Array.from({ length: categories }, () => Array<number>(categories).fill(0));
    let n = 0;
    first.forEach((a, i) => {
        if (table[a]?.[second[i]] === undefined) return;
        table[a][second[i]]++;
        n++;
    });
    const same = table.reduce((sum, row, i) => sum + row[i], 0);
    // In whole numbers, so that complete agreement compares exactly.
    const byChance = table.reduce((sum, row, i) => sum + row.reduce((x, y) => x + y, 0) * table.reduce((x, r) => x + r[i], 0), 0);
    const observed = n ? same / n : 0;
    const expected = n ? byChance / (n * n) : 0;
    const kappa = n && byChance !== n * n ? (observed - expected) / (1 - expected) : null;
    const error = kappa === null ? 0 : Math.sqrt(observed * (1 - observed) / n) / (1 - expected);
    return {
        n, same, observed, expected, kappa, table,
        interval: kappa !== null && error > 0 ? [Math.max(-1, kappa - 1.96 * error), Math.min(1, kappa + 1.96 * error)] : null
    };
};

/** The label a text ends up with: the shared one, or what was settled on afterwards. */
export const finalOf = (i: number, first: number[], second: number[], settled: Record<string, number>): number =>
    first[i] === second[i] ? first[i] : settled[i] ?? NONE;

/** Text a spreadsheet would run as a formula; a value such as "-0.3 (p < 0.05)" is not one. */
const RUNS = /^(?:[=@]|[+-](?=.*(?:[|!]|[A-Za-z]\()))/s;

const cell = (value: string | number): string => {
    const text = typeof value === 'string' && RUNS.test(value) ? `'${value}` : String(value);
    return /[",;\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const csvOf = (rows: (string | number)[][]): string => rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';

/** One row per text: number, text, each person's label, the final one. */
export const toCsv = (set: Labeling, items: string[], first: number[], second: number[], settled: Record<string, number>): string =>
    csvOf([['n', 'text', ...set.raterNames, 'final'], ...items.map((text, i) => [
        i + 1, text, ...[first[i], second[i], finalOf(i, first, second, settled)].map(c => set.categories[c] ?? '')
    ])]);
