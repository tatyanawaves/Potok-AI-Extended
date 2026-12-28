import { CalcError, isMissing, numberOf, quantile, type Table } from './calcCore';
import { tCritical } from './statistics';

/**
 * Charts of a calculation's table, drawn by fixed rules as an SVG that stands
 * on its own: on white, for a paper. The choice of columns is kept with the
 * calculation, never the picture, so anyone can draw it again. Pure.
 */

export const CHART_KINDS = ['points', 'line', 'bars', 'histogram', 'box'] as const;
export type ChartKind = typeof CHART_KINDS[number];
export interface Chart {
    kind: ChartKind;
    /** Column names. `y` is '' for a histogram; '' as `x` of a box plot takes all rows together. */
    x: string;
    y: string;
    /** Colours points and lines; '' for none. */
    group: string;
    /** What the axes say instead of the column names. */
    xLabel: string;
    yLabel: string;
}
export const MAX_LABEL = 100;
export const MAX_CHART = 1000;
export const MAX_GROUPS = 3;
export const MAX_CATEGORIES = 20;
export const MAX_POINTS = 5000;

const WORDS = {
    en: {
        count: 'Rows', rows: (n: number, missing: number) => `Rows: ${n}${missing ? `; left out, no value: ${missing}` : ''}`,
        points: 'Each dot is a row.', line: 'Each dot is the mean at that x.', bars: 'Bar: mean. Whisker: 95% confidence interval of the mean.',
        histogram: (from: string) => `Bin width: ${from}; a bin includes its left edge.`,
        box: 'Box: quartiles and median. Whiskers: up to 1.5 of the box height. Dots: values beyond them.', all: 'All rows', decimal: '.',
        problems: { groups: `More than ${MAX_GROUPS} groups: colours would be hard to tell apart`, categories: `More than ${MAX_CATEGORIES} categories`, points: `More than ${MAX_POINTS} points`, none: 'No rows with values', column: 'Choose the columns' }
    },
    ru: {
        count: 'Строк', rows: (n: number, missing: number) => `Строк: ${n}${missing ? `; пропущено без значения: ${missing}` : ''}`,
        points: 'Каждая точка — строка таблицы.', line: 'Каждая точка — среднее при этом x.', bars: 'Столбик: среднее. Отрезок: 95% доверительный интервал среднего.',
        histogram: (width: string) => `Ширина интервала: ${width}; левая граница входит в интервал.`,
        box: 'Ящик: квартили и медиана. Усы: до 1,5 высоты ящика. Точки: значения за ними.', all: 'Все строки', decimal: ',',
        problems: { groups: `Групп больше ${MAX_GROUPS}: цвета будет трудно различить`, categories: `Категорий больше ${MAX_CATEGORIES}`, points: `Точек больше ${MAX_POINTS}`, none: 'Нет строк со значениями', column: 'Выберите столбцы' }
    },
    kk: {
        count: 'Жол саны', rows: (n: number, missing: number) => `Жол саны: ${n}${missing ? `; мәні жоқ, өткізілді: ${missing}` : ''}`,
        points: 'Әр нүкте — кестенің бір жолы.', line: 'Әр нүкте — осы x кезіндегі орташа мән.', bars: 'Баған: орташа мән. Кесінді: орташаның 95% сенімділік аралығы.',
        histogram: (width: string) => `Аралық ені: ${width}; сол жақ шегі аралыққа кіреді.`,
        box: 'Жәшік: квартильдер мен медиана. Мұрттар: жәшік биіктігінің 1,5 еселігіне дейін. Нүктелер: одан тыс мәндер.', all: 'Барлық жол', decimal: ',',
        problems: { groups: `Топ саны ${MAX_GROUPS}-тен көп: түстерді ажырату қиын болады`, categories: `Санат саны ${MAX_CATEGORIES}-дан көп`, points: `Нүкте саны ${MAX_POINTS}-нан көп`, none: 'Мәні бар жол жоқ', column: 'Бағандарды таңдаңыз' }
    }
};
export type ChartWords = typeof WORDS.ru;
export const chartWords = (language?: string): ChartWords => WORDS[language as keyof typeof WORDS] ?? WORDS.ru;

export type ChartProblem = keyof ChartWords['problems'];
export class ChartError extends Error {
    constructor(public problem: ChartProblem) { super(problem); }
}

/** Which columns a kind needs before it can be drawn. */
export const needs = (kind: ChartKind) => ({ x: kind !== 'box', y: kind !== 'histogram', group: kind === 'points' || kind === 'line' });

/** The stored text of a chart; '' for none. */
export const chartText = (chart: Chart | null): string => {
    if (!chart) return '';
    const { y, group } = needs(chart.kind);
    return JSON.stringify({ ...chart, y: y ? chart.y : '', group: group ? chart.group : '' });
};
/** Reads what was stored; null for nothing or for what this version cannot draw. */
export const chartFrom = (text: unknown): Chart | null => {
    if (typeof text !== 'string' || !text) return null;
    try {
        const c = JSON.parse(text);
        const name = (v: unknown) => typeof v === 'string' ? v : '';
        return CHART_KINDS.includes(c?.kind) ? {
            kind: c.kind, x: name(c.x), y: name(c.y), group: name(c.group), xLabel: name(c.xLabel).slice(0, MAX_LABEL), yLabel: name(c.yLabel).slice(0, MAX_LABEL)
        } : null;
    } catch { return null; }
};

// --- Scales ---

/** Round marks that cover the values: steps of 1, 2 or 5 and tens of them. */
export const ticksOf = (min: number, max: number, about = 5): { ticks: number[], step: number } => {
    if (min === max) { const pad = Math.abs(min) / 2 || 1; min -= pad; max += pad; }
    const raw = (max - min) / about, ten = 10 ** Math.floor(Math.log10(raw)), part = raw / ten;
    const step = (part <= 1 ? 1 : part <= 2 ? 2 : part <= 5 ? 5 : 10) * ten;
    // The small allowance keeps 0.3 / 0.1 at 3 rather than at 4.
    const first = Math.floor(min / step + 1e-9), last = Math.ceil(max / step - 1e-9);
    return { ticks: Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12))), step };
};

const written = (x: number, words: ChartWords): string => {
    const size = Math.abs(x);
    const text = size && (size >= 1e7 || size < 1e-4) ? x.toExponential().replace(/^(-?\d\.\d{3})\d+/, '$1') : String(Number(x.toPrecision(6)));
    return text.replace('.', words.decimal).replace(/^-/, '−').replace(/e\+?/, '·10^').replace(/\^-/, '^−');
};

const escape = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const cut = (text: string, max: number): string => [...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text;

// --- Drawing ---

/** Told apart in the usual kinds of colour blindness; the shape says the same without colour. */
const COLORS = ['#257de0', '#f47230', '#00b894'];
const DASHES = ['', '8 4', '2 4'];
const INK = '#191919', SOFT = '#666666', GRID = '#e7e7e7', AXIS = '#8a8a8a';
const TOP = 16, RIGHT = 20;

const marker = (shape: number, x: number, y: number, title = ''): string => {
    const at = (n: number) => n.toFixed(1);
    const paint = `fill="${COLORS[shape]}" fill-opacity="0.8" stroke="#fff" stroke-width="1"`;
    const tip = title ? `<title>${escape(title)}</title>` : '';
    return shape === 0 ? `<circle cx="${at(x)}" cy="${at(y)}" r="4.5" ${paint}>${tip}</circle>`
        : shape === 1 ? `<rect x="${at(x - 4)}" y="${at(y - 4)}" width="8" height="8" ${paint}>${tip}</rect>`
            : `<path d="M${at(x)} ${at(y - 5.5)}L${at(x + 5)} ${at(y + 4)}H${at(x - 5)}z" ${paint}>${tip}</path>`;
};

const wrap = (text: string, width: number): string[] => text.split(' ').reduce<string[]>((lines, word) => {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + word.length < width) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    return lines;
}, []);

/** The chart as a picture that stands on its own; `narrow` keeps its words readable on a phone. Throws ChartError or CalcError. */
export const chartSvg = (chart: Chart, table: Table, language?: string, narrow = false): string => {
    const WIDTH = narrow ? 360 : 720;
    const words = chartWords(language), { kind } = chart, needed = needs(kind);
    if ((needed.x && !chart.x) || (needed.y && !chart.y)) throw new ChartError('column');
    const place = (name: string) => {
        const at = table.columns.indexOf(name);
        if (at < 0) throw new CalcError('unknown', name);
        return at;
    };
    /** null when empty; anything else that is not a number is said, not skipped. */
    const number = (row: string[], at: number, line: number): number | null => {
        const cell = row[at] ?? '';
        if (isMissing(cell)) return null;
        const n = numberOf(cell);
        if (n === null) throw new CalcError('notNumber', `${table.columns[at]}, ${line + 1}: ${cell.slice(0, 40)}`);
        return n;
    };
    const say = (n: number) => written(n, words);
    const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    let missing = 0;

    /** Rows by what stands in a column, in the order they come, or by size when all are numbers. */
    const byKind = (column: string, value: (row: string[], line: number) => number | null, max: number, problem: ChartProblem): [string, number[]][] => {
        const at = column ? place(column) : -1, found = new Map<string, number[]>();
        table.rows.forEach((row, line) => {
            const key = at < 0 ? words.all : (row[at] ?? '').trim(), v = value(row, line);
            if ((at >= 0 && isMissing(key)) || v === null) { missing++; return; }
            const list = found.get(key);
            if (list) list.push(v); else found.set(key, [v]);
        });
        if (!found.size) throw new ChartError('none');
        if (found.size > max) throw new ChartError(problem);
        const all = [...found];
        return at >= 0 && all.every(([k]) => numberOf(k) !== null) ? all.sort((a, b) => numberOf(a[0])! - numberOf(b[0])!) : all;
    };

    let yTicks: ReturnType<typeof ticksOf>, xTicks: ReturnType<typeof ticksOf> | null = null;
    let names: string[] = [], legend: string[] = [], about: string;
    let draw: (x: (v: number) => number, y: (v: number) => number, band: number) => string;
    let used: number;
    const range = (xs: number[]): [number, number] => [xs.reduce((a, b) => Math.min(a, b), Infinity), xs.reduce((a, b) => Math.max(a, b), -Infinity)];

    if (kind === 'points' || kind === 'line') {
        const [xAt, yAt] = [place(chart.x), place(chart.y)], groupAt = chart.group ? place(chart.group) : -1;
        const groups = new Map<string, [number, number][]>();
        table.rows.forEach((row, line) => {
            const x = number(row, xAt, line), y = number(row, yAt, line), group = groupAt < 0 ? '' : (row[groupAt] ?? '').trim();
            if (x === null || y === null || (groupAt >= 0 && isMissing(group))) { missing++; return; }
            const list = groups.get(group);
            if (list) list.push([x, y]); else groups.set(group, [[x, y]]);
        });
        if (!groups.size) throw new ChartError('none');
        if (groups.size > MAX_GROUPS) throw new ChartError('groups');
        used = total([...groups.values()].map(g => g.length));
        const series = [...groups.values()].map(points => {
            if (kind === 'points') return points;
            const at = new Map<number, number[]>();
            for (const [x, y] of points) { const list = at.get(x); if (list) list.push(y); else at.set(x, [y]); }
            return [...at].map(([x, ys]): [number, number] => [x, total(ys) / ys.length]).sort((a, b) => a[0] - b[0]);
        });
        if (total(series.map(s => s.length)) > MAX_POINTS) throw new ChartError('points');
        const all = series.flat();
        xTicks = ticksOf(...range(all.map(p => p[0])), 6);
        yTicks = ticksOf(...range(all.map(p => p[1])));
        legend = groupAt < 0 ? [] : [...groups.keys()];
        about = words[kind];
        draw = (x, y) => series.map((points, s) => {
            const line = kind === 'line' && points.length > 1
                ? `<path d="M${points.map(([a, b]) => `${x(a).toFixed(1)} ${y(b).toFixed(1)}`).join('L')}" fill="none" stroke="${COLORS[s]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${DASHES[s] && ` stroke-dasharray="${DASHES[s]}"`}/>` : '';
            return line + points.map(([a, b]) => marker(s, x(a), y(b), `${legend[s] ? `${legend[s]}: ` : ''}${say(a)}; ${say(b)}`)).join('');
        }).join('');
    } else if (kind === 'histogram') {
        const at = place(chart.x);
        const xs = table.rows.flatMap((row, line) => { const x = number(row, at, line); if (x === null) missing++; return x === null ? [] : [x]; });
        if (!xs.length) throw new ChartError('none');
        used = xs.length;
        // Sturges's rule, then rounded to a step people can read.
        xTicks = ticksOf(...range(xs), Math.min(30, Math.ceil(Math.log2(xs.length)) + 1));
        const { step } = xTicks, first = Math.round(xTicks.ticks[0] / step);
        const place_ = (x: number) => Math.floor(x / step + 1e-9) - first;
        // A largest value on the last edge gets a bin of its own rather than breaking the rule.
        const bins = Array<number>(Math.max(xTicks.ticks.length - 1, place_(range(xs)[1]) + 1)).fill(0);
        for (const x of xs) bins[place_(x)]++;
        const edges = Array.from({ length: bins.length + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
        xTicks = { ticks: edges, step };
        const top = ticksOf(0, Math.max(...bins));
        yTicks = top.step < 1 ? ticksOf(0, Math.max(...bins), 1) : top;
        about = words.histogram(say(step));
        draw = (x, y) => bins.map((n, i) => n ? `<rect x="${(x(edges[i]) + 1).toFixed(1)}" y="${y(n).toFixed(1)}" width="${Math.max(1, x(edges[i + 1]) - x(edges[i]) - 2).toFixed(1)}" height="${(y(0) - y(n)).toFixed(1)}" fill="${COLORS[0]}"><title>${say(edges[i])} – ${say(edges[i + 1])}: ${n}</title></rect>` : '').join('');
    } else {
        const yAt = place(chart.y);
        const groups = byKind(chart.x, (row, line) => number(row, yAt, line), MAX_CATEGORIES, 'categories');
        names = groups.map(([name]) => name);
        used = total(groups.map(([, xs]) => xs.length));
        about = words[kind];
        if (kind === 'bars') {
            const bars = groups.map(([name, xs]) => {
                const mean = total(xs) / xs.length;
                // One value has no interval, and none is drawn.
                const half = xs.length > 1 ? tCritical(0.05, xs.length - 1) * Math.sqrt(total(xs.map(x => (x - mean) ** 2)) / (xs.length - 1) / xs.length) : 0;
                return { name, n: xs.length, mean, half };
            });
            // Bars start at zero, or their lengths would mislead.
            yTicks = ticksOf(...range([0, ...bars.flatMap(b => [b.mean - b.half, b.mean + b.half])]));
            draw = (x, y, band) => bars.map((b, i) => {
                const width = Math.min(56, band * 0.6), at = x(i), low = Math.min(y(0), y(b.mean));
                const whisker = b.half ? `<path d="M${at - 6} ${y(b.mean + b.half).toFixed(1)}h12M${at - 6} ${y(b.mean - b.half).toFixed(1)}h12M${at} ${y(b.mean + b.half).toFixed(1)}V${y(b.mean - b.half).toFixed(1)}" stroke="${INK}" stroke-width="1.5" fill="none"/>` : '';
                return `<g><title>${escape(b.name)}: ${say(b.mean)}${b.half ? ` ± ${say(b.half)}` : ''}; n = ${b.n}</title><rect x="${(at - width / 2).toFixed(1)}" y="${low.toFixed(1)}" width="${width.toFixed(1)}" height="${Math.abs(y(0) - y(b.mean)).toFixed(1)}" fill="${COLORS[0]}"/>${whisker}</g>`;
            }).join('');
        } else {
            const boxes = groups.map(([name, xs]) => {
                const [q1, median, q3] = [0.25, 0.5, 0.75].map(p => quantile(xs, p)), reach = 1.5 * (q3 - q1);
                const [low, high] = range(xs.filter(x => x >= q1 - reach && x <= q3 + reach));
                return { name, n: xs.length, q1, median, q3, low, high, out: [...new Set(xs.filter(x => x < low || x > high))] };
            });
            if (total(boxes.map(b => b.out.length)) > MAX_POINTS) throw new ChartError('points');
            yTicks = ticksOf(...range(groups.flatMap(([, xs]) => xs)));
            draw = (x, y, band) => boxes.map((b, i) => {
                const width = Math.min(64, band * 0.6), at = x(i), left = (at - width / 2).toFixed(1), h = (v: number) => y(v).toFixed(1);
                return `<g><title>${escape(b.name)}: ${say(b.median)} (${say(b.q1)} – ${say(b.q3)}); n = ${b.n}</title>`
                    + `<path d="M${at} ${h(b.high)}V${h(b.q3)}M${at} ${h(b.q1)}V${h(b.low)}M${at - 8} ${h(b.high)}h16M${at - 8} ${h(b.low)}h16" stroke="${INK}" stroke-width="1.5" fill="none"/>`
                    + `<rect x="${left}" y="${h(b.q3)}" width="${width.toFixed(1)}" height="${(y(b.q1) - y(b.q3)).toFixed(1)}" fill="#cce3fd" stroke="${COLORS[0]}" stroke-width="1.5"/>`
                    + `<path d="M${left} ${h(b.median)}h${width.toFixed(1)}" stroke="${INK}" stroke-width="2.5"/></g>${b.out.map(v => marker(0, at, y(v), say(v))).join('')}`;
            }).join('');
        }
    }

    const xName = chart.xLabel || chart.x, yName = chart.yLabel || (kind === 'histogram' ? words.count : chart.y);
    const yTexts = yTicks.ticks.map(say);
    const left = 44 + Math.max(...yTexts.map(l => l.length)) * 7.5;
    const band = (WIDTH - left - RIGHT) / Math.max(1, names.length);
    // Names that would run into each other are turned.
    const turned = names.some(n => n.length * 7.5 > band - 8), texts = names.map(n => cut(n, turned ? 18 : 60));
    const below = turned ? Math.max(...texts.map(n => n.length)) * 5 + 22 : 24;
    const foot = wrap(`${about} ${words.rows(used, missing)}`, WIDTH / 6.2);
    const HEIGHT = (narrow ? 330 : 426) + foot.length * 14;
    // Names of groups go one under another where a line is too short for them.
    const stacked = 72 * legend.length + legend.reduce((n, l) => n + Math.min(24, l.length) * 7.5, 0) > WIDTH - left;
    const top = TOP + (legend.length ? 24 + (stacked ? 20 * (legend.length - 1) : 0) : 0), floor = HEIGHT - 34 - foot.length * 14 - below;
    const [y0, y1] = [yTicks.ticks[0], yTicks.ticks[yTicks.ticks.length - 1]];
    const y = (v: number) => floor - (v - y0) / (y1 - y0) * (floor - top);
    const [x0, x1] = xTicks ? [xTicks.ticks[0], xTicks.ticks[xTicks.ticks.length - 1]] : [0, 1];
    const x = (v: number) => xTicks ? left + (v - x0) / (x1 - x0) * (WIDTH - left - RIGHT) : left + (v + 0.5) * band;

    let body = yTicks.ticks.map((v, i) => `<path d="M${left} ${y(v).toFixed(1)}H${WIDTH - RIGHT}" stroke="${GRID}"/><text x="${left - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" fill="${SOFT}">${yTexts[i]}</text>`).join('');
    if (xTicks) {
        const labels = xTicks.ticks.map(say), every = Math.ceil(labels.length * (Math.max(...labels.map(l => l.length)) * 7.5 + 12) / (WIDTH - left - RIGHT));
        body += xTicks.ticks.map((v, i) => `<path d="M${x(v).toFixed(1)} ${floor}v5" stroke="${AXIS}"/>${i % every ? '' : `<text x="${x(v).toFixed(1)}" y="${floor + 19}" text-anchor="middle" fill="${SOFT}">${labels[i]}</text>`}`).join('');
    } else body += texts.map((n, i) => turned
        ? `<text transform="translate(${(x(i) + 4).toFixed(1)} ${floor + 16}) rotate(-35)" text-anchor="end" fill="${SOFT}">${escape(n)}</text>`
        : `<text x="${x(i).toFixed(1)}" y="${floor + 19}" text-anchor="middle" fill="${SOFT}">${escape(n)}</text>`).join('');
    body += draw(x, y, band);
    const base = kind === 'bars' ? y(0) : floor;
    body += `<path d="M${left} ${base.toFixed(1)}H${WIDTH - RIGHT}" stroke="${AXIS}"/>`;
    let at = left;
    for (const [i, raw] of legend.entries()) {
        const name = cut(raw, 24), row = stacked ? 18 + 20 * i : 18;
        body += (kind === 'line' ? `<path d="M${at - 6} ${row}h24" stroke="${COLORS[i]}" stroke-width="2"${DASHES[i] && ` stroke-dasharray="${DASHES[i]}"`}/>` : '')
            + marker(i, at + 6, row) + `<text x="${at + 24}" y="${row + 4}" fill="${INK}">${escape(name)}</text>`;
        if (!stacked) at += 48 + name.length * 7.5;
    }
    body += `<text x="${(left + WIDTH - RIGHT) / 2}" y="${floor + below + 14}" text-anchor="middle" fill="${INK}">${escape(cut(xName, narrow ? 38 : 80))}</text>`
        + `<text transform="translate(18 ${(top + floor) / 2}) rotate(-90)" text-anchor="middle" fill="${INK}">${escape(cut(yName, narrow ? 30 : 44))}</text>`
        + foot.map((l, i) => `<text x="${WIDTH / 2}" y="${HEIGHT - 10 - 14 * (foot.length - 1 - i)}" text-anchor="middle" font-size="11" fill="${SOFT}">${escape(l)}</text>`).join('');
    const label = `${[yName, xName, chart.group && legend.length ? chart.group : ''].filter(Boolean).join(' / ')}. ${about} ${words.rows(used, missing)}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="${escape(label)}" font-family="Arial, sans-serif" font-size="13">`
        + `<rect width="${WIDTH}" height="${HEIGHT}" fill="#fff"/>${body}</svg>`;
};
