import { readTable } from './labelingCore';
import { chi2Upper, tCritical, tTwoSided } from './statistics';

/**
 * Calculations anyone on the board can repeat: a number from a paper, the
 * data and the formula it comes from. The formula is worked out here, by
 * fixed rules and without AI. Pure; storage is in ./calculations.
 *
 *   mean(after - before, group = "A") / sd(before)
 *
 * What stands inside a function is worked out for every row; a condition
 * after the values keeps only the rows it holds for.
 */

/** Goes up when the same formula could give another number. */
export const ENGINE = 1;
export const MAX_FORMULA = 1000;
/** A Firestore document holds 1 MiB. */
export const MAX_DATA_BYTES = 900_000;

export type CalcProblem = 'syntax' | 'unknown' | 'notNumber' | 'noRows' | 'column' | 'arguments' | 'notFinite' | 'table' | 'type' | 'groups';
export class CalcError extends Error {
    constructor(public problem: CalcProblem, public detail = '') { super(`${problem}: ${detail}`); }
}

// --- Data ---

export interface Table { columns: string[]; rows: string[][] }

export const tableOf = (text: string): Table => {
    const [columns = [], ...rows] = text.trim() ? readTable(text) : [];
    const twice = columns.find((c, i) => c && columns.indexOf(c) !== i);
    if (twice) throw new CalcError('table', twice);
    return { columns, rows };
};

const MISSING = /^(|na|n\/a|nan|null|\.|-|–|—)$/i;
export const isMissing = (cell: string): boolean => MISSING.test(cell);

/** Reads "1.5", "1,5", "1 234,5", "1,234.5", "−3" and "45%" (0.45); null for anything else. */
export const numberOf = (raw: string): number | null => {
    let s = raw.trim().replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/^[−–]/, '-');
    const percent = /%$/.test(s);
    if (percent) s = s.slice(0, -1).trim();
    if (/^[+-]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) s = s.replace(/ /g, '');
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$|^[+-]?\d{1,3}(,\d{3}){2,}$/.test(s)) s = s.replace(/,/g, '');
    else if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(',', '.');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? percent ? n / 100 : n : null;
};

export interface ColumnSummary { name: string; numbers: number; missing: number; other: number; min: number; max: number;
    /** "1,234", which may be a thousand and more or one and a bit: how many, and the first. */
    doubtful: number; example: string }
/** What was read in each column, so that a misread one can be seen. */
export const summaryOf = (table: Table): ColumnSummary[] => table.columns.map((name, c) => {
    const s: ColumnSummary = { name, numbers: 0, missing: 0, other: 0, min: Infinity, max: -Infinity, doubtful: 0, example: '' };
    for (const row of table.rows) {
        const cell = row[c] ?? '', n = numberOf(cell);
        if (isMissing(cell)) s.missing++;
        else if (n === null) s.other++;
        else { s.numbers++; s.min = Math.min(s.min, n); s.max = Math.max(s.max, n); }
        if (/^[+-]?[1-9]\d{0,2},\d{3}$/.test(cell) && !s.doubtful++) s.example = cell;
    }
    return s;
});

// --- Formula ---

type Node =
    | { is: 'number', value: number } | { is: 'text', value: string } | { is: 'column', name: string }
    | { is: 'call', name: string, args: Node[] } | { is: 'minus' | 'not', of: Node } | { is: 'op', op: string, a: Node, b: Node };
/** null: no value. A cell keeps its place, for a message about it. */
type Value = number | string | boolean | null | Cell;
interface Cell { text: string; column: string; row: number }

const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|"([^"]*)"|\[([^\]]+)\]|([\p{L}_][\p{L}\p{N}_]*)|(<=|>=|<>|!=|[-+*/^()=<>,;])|(\S))/iuy;

const parse = (formula: string): Node => {
    const tokens: { kind: 'number' | 'text' | 'column' | 'word' | 'sign', text: string }[] = [];
    const source = formula.replace(/[−–]/g, '-').replace(/[«»“”„]/g, '"').replace(/×|·/g, '*').replace(/÷/g, '/').trim();
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
        const m = TOKEN.exec(source);
        if (!m) break;
        if (m[6] !== undefined) throw new CalcError('syntax', m[6]);
        const kind = (['number', 'text', 'column', 'word', 'sign'] as const)[m.slice(1, 6).findIndex(x => x !== undefined)];
        tokens.push({ kind, text: m.slice(1, 6).find(x => x !== undefined)! });
    }
    let at = 0;
    const sign = (...signs: string[]) => {
        const t = tokens[at];
        return t?.kind === 'sign' && signs.includes(t.text) ? tokens[at++].text : null;
    };
    const word = (w: string) => tokens[at]?.kind === 'word' && tokens[at].text.toLowerCase() === w && Boolean(++at);
    const fail = (): never => { throw new CalcError('syntax', tokens[at]?.text ?? ''); };
    const need = (s: string) => { if (!sign(s)) fail(); };

    const either = (): Node => { let a = both(); while (word('or')) a = { is: 'op', op: 'or', a, b: both() }; return a; };
    const both = (): Node => { let a = negated(); while (word('and')) a = { is: 'op', op: 'and', a, b: negated() }; return a; };
    const negated = (): Node => word('not') ? { is: 'not', of: negated() } : compared();
    const compared = (): Node => {
        const a = sum(), op = sign('=', '!=', '<>', '<=', '>=', '<', '>');
        return op ? { is: 'op', op: op === '<>' ? '!=' : op, a, b: sum() } : a;
    };
    const sum = (): Node => { let a = product(); for (let op = sign('+', '-'); op; op = sign('+', '-')) a = { is: 'op', op, a, b: product() }; return a; };
    const product = (): Node => { let a = signed(); for (let op = sign('*', '/'); op; op = sign('*', '/')) a = { is: 'op', op, a, b: signed() }; return a; };
    // As in mathematics, and unlike Excel: -2^2 is -4.
    const signed = (): Node => sign('-') ? { is: 'minus', of: signed() } : sign('+') ? signed() : power();
    const power = (): Node => { const a = atom(); return sign('^') ? { is: 'op', op: '^', a, b: signed() } : a; };
    const atom = (): Node => {
        if (sign('(')) { const inside = either(); need(')'); return inside; }
        const t = tokens[at++];
        if (!t || t.kind === 'sign') { at--; return fail(); }
        if (t.kind === 'number') return { is: 'number', value: Number(t.text) };
        if (t.kind === 'text') return { is: 'text', value: t.text };
        if (t.kind === 'column' || !sign('(')) return { is: 'column', name: t.text.trim() };
        const args: Node[] = [];
        if (!sign(')')) { do args.push(either()); while (sign(',', ';')); need(')'); }
        return { is: 'call', name: t.text.toLowerCase(), args };
    };
    const whole = either();
    if (at < tokens.length) fail();
    return whole;
};

/** Neumaier's sum: many small numbers beside a large one do not get lost. */
const total = (xs: number[]): number => {
    let sum = 0, lost = 0;
    for (const x of xs) {
        const next = sum + x;
        lost += Math.abs(sum) >= Math.abs(x) ? (sum - next) + x : (x - next) + sum;
        sum = next;
    }
    return sum + lost;
};
const mean = (xs: number[]) => total(xs) / xs.length;
const squares = (xs: number[]) => { const m = mean(xs); return total(xs.map(x => (x - m) ** 2)); };
const variance = (xs: number[]) => {
    if (xs.length < 2) throw new CalcError('noRows');
    return squares(xs) / (xs.length - 1);
};
/** Type 7, as in R and in Excel's PERCENTILE.INC. */
export const quantile = (xs: number[], p: number) => {
    if (!(p >= 0 && p <= 1)) throw new CalcError('arguments', 'quantile');
    const sorted = [...xs].sort((a, b) => a - b), place = (xs.length - 1) * p, low = Math.floor(place);
    return sorted[low] + (place - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
};

/** Over one value a row. */
const OVER_ROWS: Record<string, (xs: number[]) => number> = {
    mean, sum: total, median: xs => quantile(xs, 0.5), variance, sd: xs => Math.sqrt(variance(xs)), sdp: xs => Math.sqrt(squares(xs) / xs.length),
    se: xs => Math.sqrt(variance(xs) / xs.length),
    // Half the 95% confidence interval of the mean: mean(x) - ci95(x) … mean(x) + ci95(x).
    ci95: xs => tCritical(0.05, xs.length - 1) * Math.sqrt(variance(xs) / xs.length), min: xs => xs.reduce((a, b) => Math.min(a, b)), max: xs => xs.reduce((a, b) => Math.max(a, b))
};
const products = (xs: number[], ys: number[]) => { const mx = mean(xs), my = mean(ys); return total(xs.map((x, i) => (x - mx) * (ys[i] - my))); };
const corr = (xs: number[], ys: number[]) => products(xs, ys) / Math.sqrt(squares(xs) * squares(ys));
const pairedT = (xs: number[], ys: number[]) => { const d = xs.map((x, i) => x - ys[i]); return mean(d) / Math.sqrt(variance(d) / d.length); };
/** At least `least` rows, or a p-value would mean nothing. */
const enough = (xs: number[], least: number) => { if (xs.length < least) throw new CalcError('noRows'); };

/** Over two values a row. As in Excel, y goes first in slope and intercept. */
const OVER_PAIRS: Record<string, (xs: number[], ys: number[]) => number> = {
    corr,
    corr_p: (xs, ys) => { enough(xs, 3); const r = corr(xs, ys), df = xs.length - 2; return tTwoSided(r * Math.sqrt(df / (1 - r * r)), df); },
    slope: (ys, xs) => products(xs, ys) / squares(xs),
    intercept: (ys, xs) => mean(ys) - products(xs, ys) / squares(xs) * mean(xs),
    paired_t: pairedT,
    paired_p: (xs, ys) => tTwoSided(pairedT(xs, ys), xs.length - 1)
};
/** Welch's test: two groups whose variances may differ. */
const welch = (xs: number[], ys: number[]): { t: number, df: number } => {
    const a = variance(xs) / xs.length, b = variance(ys) / ys.length;
    return { t: (mean(xs) - mean(ys)) / Math.sqrt(a + b), df: (a + b) ** 2 / (a * a / (xs.length - 1) + b * b / (ys.length - 1)) };
};
const OVER_GROUPS: Record<string, (xs: number[], ys: number[]) => number> = {
    welch_t: (xs, ys) => welch(xs, ys).t,
    welch_p: (xs, ys) => { const { t, df } = welch(xs, ys); return tTwoSided(t, df); }
};
/** Pearson's test of independence, without Yates's correction. */
const independence = (pairs: [string, string][]): { chi2: number, df: number } => {
    const count = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
    const rows = count(pairs.map(p => p[0])), columns = count(pairs.map(p => p[1])), cells = count(pairs.map(p => JSON.stringify(p)));
    const parts = [...rows].flatMap(([r, a]) => [...columns].map(([c, b]) => {
        const expected = a * b / pairs.length;
        return ((cells.get(JSON.stringify([r, c])) ?? 0) - expected) ** 2 / expected;
    }));
    if (rows.size < 2 || columns.size < 2) throw new CalcError('noRows');
    return { chi2: total(parts), df: (rows.size - 1) * (columns.size - 1) };
};
const OVER_KINDS: Record<string, (pairs: [string, string][]) => number> = {
    chi2: pairs => independence(pairs).chi2,
    chi2_p: pairs => { const { chi2, df } = independence(pairs); return chi2Upper(chi2, df); }
};
const OF_NUMBER: Record<string, (x: number) => number> = { abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log10: Math.log10 };
export const FUNCTIONS = ['count', 'distinct', ...Object.keys(OVER_ROWS), 'quantile', ...Object.keys(OVER_PAIRS), ...Object.keys(OVER_GROUPS), ...Object.keys(OVER_KINDS), ...Object.keys(OF_NUMBER), 'round'];

export interface CalcResult {
    value: number;
    /** For every function over rows: how many it used, and how many had no value. */
    used: { name: string, rows: number, missing: number }[];
}

export const calculate = (formula: string, table: Table): CalcResult => {
    const { columns, rows } = table;
    const used: CalcResult['used'] = [];
    const known = new Map<Node, number>();
    const isCell = (v: Value): v is Cell => typeof v === 'object' && v !== null;

    const number = (v: Value): number | null => {
        if (v === null) return null;
        if (typeof v === 'number') return v;
        if (typeof v === 'boolean') return v ? 1 : 0;
        const n = isCell(v) ? numberOf(v.text) : null;
        if (n === null) throw new CalcError('notNumber', isCell(v) ? `${v.column}, ${v.row}: ${v.text.slice(0, 40)}` : String(v));
        return n;
    };
    const truth = (v: Value): boolean | null => {
        if (v === null) return null;
        if (typeof v === 'boolean') return v;
        throw new CalcError('type');
    };
    const compare = (op: string, a: Value, b: Value): boolean | null => {
        if (a === null || b === null) return null;
        const [x, y] = [a, b].map(v => isCell(v) ? numberOf(v.text) : typeof v === 'string' ? numberOf(v) : number(v));
        if (x !== null && y !== null) return op === '=' ? x === y : op === '!=' ? x !== y : op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
        if (op !== '=' && op !== '!=') { number(a); number(b); throw new CalcError('type'); }
        const text = (v: Value) => isCell(v) ? v.text : String(v);
        return (text(a) === text(b)) === (op === '=');
    };

    const overRows = (node: Node & { is: 'call' }): number => {
        const { name, args } = node;
        if (Object.hasOwn(OVER_GROUPS, name)) {
            if (args.length !== 3) throw new CalcError('arguments', name);
            const groups: [number[], number[]] = [[], []], missing = [0, 0];
            rows.forEach((_, row) => {
                const [a, b] = [truth(work(args[1], row)) === true, truth(work(args[2], row)) === true];
                if (a && b) throw new CalcError('groups', `${row + 1}`);
                if (!a && !b) return;
                const x = number(work(args[0], row));
                if (x === null) missing[a ? 0 : 1]++; else groups[a ? 0 : 1].push(x);
            });
            groups.forEach((g, i) => used.push({ name: `${name}, ${i + 1}`, rows: g.length, missing: missing[i] }));
            return OVER_GROUPS[name](...groups);
        }
        const kinds = Object.hasOwn(OVER_KINDS, name);
        const values = kinds || Object.hasOwn(OVER_PAIRS, name) ? 2 : 1;
        const fixed = name === 'quantile' ? 1 : 0;
        if (name === 'count' ? args.length > 2 : args.length < values + fixed || args.length > values + fixed + 1) throw new CalcError('arguments', name);
        const condition = args[values + fixed];
        const kept: Value[][] = [];
        let missing = 0;
        rows.forEach((_, row) => {
            if (condition && truth(work(condition, row)) !== true) return;
            const found = args.slice(0, values).map(arg => work(arg, row));
            // A condition alone counts the rows it holds for.
            if (name === 'count' && found[0] === false) return;
            if (found.some(v => v === null)) { missing++; return; }
            kept.push(found);
        });
        used.push({ name, rows: kept.length, missing });
        if (name === 'count') return kept.length;
        if (name === 'distinct') return new Set(kept.map(([v]) => isCell(v) ? v.text : String(v))).size;
        if (kinds) return OVER_KINDS[name](kept.map(row => row.map(v => isCell(v) ? v.text : String(v)) as [string, string]));
        const [xs, ys] = Array.from({ length: values }, (_, i) => kept.map(v => number(v[i])!));
        if (!xs.length) throw new CalcError('noRows', name);
        if (name === 'quantile') return quantile(xs, number(work(args[1], null)) ?? NaN);
        return values === 2 ? OVER_PAIRS[name](xs, ys) : OVER_ROWS[name](xs);
    };

    /** `row` is null outside functions over rows, where a column has no single value. */
    const work = (node: Node, row: number | null): Value => {
        switch (node.is) {
            case 'number': case 'text': return node.value;
            case 'column': {
                const at = columns.indexOf(node.name);
                if (at < 0) throw new CalcError('unknown', node.name);
                if (row === null) throw new CalcError('column', node.name);
                const text = rows[row][at] ?? '';
                return isMissing(text) ? null : { text, column: node.name, row: row + 1 };
            }
            case 'minus': { const x = number(work(node.of, row)); return x === null ? null : -x; }
            case 'not': { const x = truth(work(node.of, row)); return x === null ? null : !x; }
            case 'op': {
                const a = work(node.a, row), b = work(node.b, row);
                if (node.op === 'and' || node.op === 'or') {
                    const [x, y] = [truth(a), truth(b)], decides = node.op === 'or';
                    return x === decides || y === decides ? decides : x === null || y === null ? null : !decides;
                }
                if (/[=<>]/.test(node.op)) return compare(node.op, a, b);
                const [x, y] = [number(a), number(b)];
                if (x === null || y === null) return null;
                return node.op === '+' ? x + y : node.op === '-' ? x - y : node.op === '*' ? x * y : node.op === '/' ? x / y : x ** y;
            }
            case 'call': {
                if (Object.hasOwn(OF_NUMBER, node.name) || node.name === 'round') {
                    if (node.args.length !== 1 && !(node.name === 'round' && node.args.length === 2)) throw new CalcError('arguments', node.name);
                    const [x, digits = 0] = node.args.map(arg => number(work(arg, row)));
                    if (x === null || digits === null) return null;
                    return node.name === 'round' ? Math.round(x * 10 ** digits) / 10 ** digits : OF_NUMBER[node.name](x);
                }
                if (!FUNCTIONS.includes(node.name)) throw new CalcError('unknown', node.name);
                // The same for every row, so once is enough.
                if (!known.has(node)) known.set(node, overRows(node));
                return known.get(node)!;
            }
        }
    };

    const value = number(work(parse(formula), null));
    if (value === null || !Number.isFinite(value)) throw new CalcError('notFinite');
    return { value, used };
};

// --- The number in the text ---

/** Whether `value`, rounded as the text rounds it, is the number stated; null when there is no number to compare. */
export const agrees = (stated: string, value: number): boolean | null => {
    const n = numberOf(stated);
    if (n === null) return null;
    const body = stated.trim().replace(/%$/, '').trim();
    const [mantissa, exponent = '0'] = body.toLowerCase().split('e');
    const grouped = /^[^.,]*(,\d{3})+$/.test(mantissa) && (mantissa.match(/,/g)?.length ?? 0) > 1;
    const digits = grouped ? 0 : mantissa.match(/[.,](\d+)$/)?.[1].length ?? 0;
    const unit = 10 ** (Number(exponent) - digits) / (/%$/.test(stated.trim()) ? 100 : 1);
    return Math.abs(value - n) <= unit / 2 * (1 + 1e-9) + Math.abs(value) * 1e-12;
};

/** Browsers may differ in the last digits of a power or a logarithm. */
export const sameResult = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

// --- What is stored ---

export interface CalcText {
    title: string;
    /** The number as the paper states it. */
    stated: string;
    formula: string;
    note: string;
    /** SHA-256 of the data, which is also its id; '' for a formula of plain numbers. */
    dataId: string;
    dataName: string;
    /** Which columns to draw and how (see ./chartCore), as JSON; absent for no chart. */
    chart?: string;
}
export interface CalcCheck { name: string; at: number; result: number }
export interface CalcVersion extends CalcText {
    entry: string;
    version: number;
    result: number;
    engine: number;
    by: string;
    byName: string;
    at: number;
    /** Members other than the author who repeated it, by account id. */
    checks: Record<string, CalcCheck>;
}

/** Each calculation with its versions, latest first; calculations by their latest change. */
export const byEntry = (versions: CalcVersion[]): CalcVersion[][] => {
    const entries = new Map<string, CalcVersion[]>();
    for (const v of versions) entries.set(v.entry, [...(entries.get(v.entry) ?? []), v]);
    return [...entries.values()].map(list => list.sort((a, b) => b.version - a.version)).sort((a, b) => b[0].at - a[0].at);
};
