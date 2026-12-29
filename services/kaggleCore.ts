/** Runs on a person's own Kaggle account: what the page and the server agree on. */

export type Machine = 'cpu' | 'gpu' | 'tpu';
export type RunState = 'queued' | 'running' | 'done' | 'failed' | 'stopped';

export const MAX_CODE = 500_000;
export const MAX_RUNS = 50;
export const MAX_DATASETS = 10;
export const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const MAX_LOG = 20_000;

/** Kaggle stops a run by itself after these: 12 hours, 9 on a TPU. */
export const maxMinutes = (machine: Machine): number => (machine === 'tpu' ? 9 : 12) * 60;

export interface KaggleRun {
    /** Made by the page, so sending twice does not start twice. */
    id: string;
    title: string;
    /** `account/notebook` on Kaggle. */
    ref: string;
    url: string;
    notebook: boolean;
    machine: Machine;
    internet: boolean;
    datasets: string[];
    minutes: number;
    startedAt: number;
    state: RunState;
    /** When we first saw it finished; Kaggle does not say when it really was. */
    seenFinishedAt?: number;
    failure?: string;
    /** False means anyone can see it on Kaggle, which we never ask for. */
    isPrivate?: boolean;
    /** A bot started it, after the person's yes. Bots see only such runs. */
    byBot?: boolean;
    /** Sources Kaggle did not find; the run goes on without them. */
    missing?: string[];
}

export interface RunOutput { log: string; files: string[]; more: boolean }

export interface Quota { used: number; total: number }
export interface KaggleStatus {
    connected: boolean;
    account?: string;
    gpu?: Quota;
    tpu?: Quota;
    resetsAt?: number;
    problem?: string;
}

export const isOver = (state: RunState): boolean => state === 'done' || state === 'failed' || state === 'stopped';

/** The first value of an enum is left out of the answer, so nothing means queued. */
export const stateOf = (status: unknown): RunState => {
    const word = String(status ?? '').toUpperCase();
    if (word.includes('COMPLETE')) return 'done';
    if (word.includes('ERROR')) return 'failed';
    if (word.includes('CANCEL')) return 'stopped';
    if (word.includes('RUNNING')) return 'running';
    return 'queued';
};

/** Hours from whichever way a duration is written: "5400s", "1.06:30:00", {seconds}, or seconds. */
export const hoursOf = (value: unknown): number | null => {
    if (value && typeof value === 'object') return hoursOf((value as any).seconds ?? null);
    if (typeof value === 'number') return Number.isFinite(value) ? value / 3600 : null;
    if (typeof value !== 'string') return null;
    const plain = value.match(/^(\d+(?:\.\d+)?)s?$/);
    if (plain) return Number(plain[1]) / 3600;
    const clock = value.match(/^(?:(\d+)\.)?(\d+):(\d\d):(\d\d(?:\.\d+)?)$/);
    return clock ? Number(clock[1] || 0) * 24 + Number(clock[2]) + Number(clock[3]) / 60 + Number(clock[4]) / 3600 : null;
};

/** Used hours include what running sessions hold: that time cannot be spent twice. */
export const quotaOf = (raw: any): Quota | undefined => {
    const total = hoursOf(raw?.total_time_allowed);
    if (total === null) return undefined;
    return { used: (hoursOf(raw.time_used) ?? 0) + (hoursOf(raw.time_reserved) ?? 0), total };
};

/** Kaggle keeps the log as JSON pieces; people need the text, and its end matters most. */
export const logText = (raw: unknown): string => {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    let text = raw;
    try {
        const pieces = JSON.parse(raw);
        if (Array.isArray(pieces)) text = pieces.map(p => String(p?.data ?? '')).join('');
    } catch { /* already plain text */ }
    text = text
        // eslint-disable-next-line no-control-regex
        .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
        // Kaggle turns every notebook into a page afterwards, and these are that tool's own warnings.
        .replace(/^\S*\/(?:mistune|nbconvert\/\S+)\.py:\d+: \w*Warning: .*\n(?:[ \t]+.*(?:\n|$))?/gm, '')
        .split('\n').filter(line => !line.startsWith('[NbConvertApp]')).join('\n')
        .trim();
    return text.length > MAX_LOG ? `…\n${text.slice(-MAX_LOG)}` : text;
};

/** `owner/name`, also out of a pasted address of the dataset. */
export const datasetOf = (text: string): string | null => {
    const path = text.trim().replace(/^https?:\/\/(www\.)?kaggle\.com\/(datasets\/)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    return /^[\w-]+\/[\w.-]+$/.test(path) ? path : null;
};

/** The tool a bot starts a run with; each call waits for the person's own yes. */
export const KAGGLE_RUN = 'kaggle_run';
/** A person has to be able to read it before saying yes. */
export const MAX_BOT_CODE = 30_000;

export type AskedRun = Pick<KaggleRun, 'title' | 'machine' | 'minutes' | 'internet' | 'datasets'> & { code: string };

/**
 * The run a bot asks for, defaults filled in: what the person is shown is
 * exactly what starts. A text says what is wrong with it, for the bot.
 */
export const askedRun = (args: Record<string, any>): AskedRun | string => {
    const code = args.code;
    if (typeof code !== 'string' || !code.trim()) return 'code is empty.';
    if (code.length > MAX_BOT_CODE) return `code is longer than ${MAX_BOT_CODE} characters.`;
    // These make text look different from what it is.
    if (/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/.test(code)) return 'code has invisible or direction-changing characters; write them as escapes.';
    const machine = args.machine ?? 'cpu';
    if (machine !== 'cpu' && machine !== 'gpu' && machine !== 'tpu') return 'machine must be cpu, gpu or tpu.';
    const minutes = Math.round(Number(args.minutes ?? 60));
    if (!(minutes >= 1 && minutes <= maxMinutes(machine))) return `minutes must be from 1 to ${maxMinutes(machine)}.`;
    const given = Array.isArray(args.datasets) ? args.datasets : args.datasets ? [args.datasets] : [];
    const { good, bad } = datasetsOf(given.join(' '));
    if (bad.length) return `not datasets written as owner/name: ${bad.join(', ').slice(0, 200)}`;
    if (good.length > MAX_DATASETS) return `at most ${MAX_DATASETS} datasets.`;
    return { title: String(args.title || '').replace(/\s+/g, ' ').trim().slice(0, 120), code, machine, minutes, internet: args.internet === true, datasets: good };
};

export const datasetsOf = (text: string): { good: string[], bad: string[] } => {
    const parts = text.split(/[\s,;]+/).filter(Boolean);
    const read = parts.map(p => datasetOf(p));
    return { good: [...new Set(read.filter((d): d is string => d !== null))], bad: parts.filter((_, i) => read[i] === null) };
};

/** A Jupyter notebook the way Kaggle takes it: no old results, each cell's text in one piece. Null when it is not one. */
export const notebookOf = (text: string): string | null => {
    try {
        const book = JSON.parse(text);
        if (!Array.isArray(book?.cells)) return null;
        for (const cell of book.cells) {
            if (Array.isArray(cell.source)) cell.source = cell.source.join('');
            if (cell.cell_type === 'code') { cell.outputs = []; cell.execution_count = null; }
        }
        return JSON.stringify(book);
    } catch {
        return null;
    }
};
