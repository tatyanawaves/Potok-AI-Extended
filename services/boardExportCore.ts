import type { Board, BoardChannel, BoardMessage } from '../types';
import type { DocumentAnalysis } from './documentAnalysisCore';
import type { KnowledgeChunk, KnowledgeDoc } from './knowledgeCore';
import { toBibtex, type Paper } from './papersCore';
import { FIELDS, byEntry, type DecisionVersion } from './decisionsCore';
import { toCsv, type Labeling } from './labelingCore';
import { byEntry as byCalculation, tableOf, type CalcVersion } from './calcCore';
import { chartFrom, chartSvg } from './chartCore';
import { portableDiagrams } from './diagramCore';
import { INCLUDE, isScreen, resultOf, screenCsv } from './screeningCore';
import { extractionCsv } from './extractionCore';
import type { Extraction } from './extraction';
import type { MemoryNote } from './memoryCore';

/** What a board's archive holds and how it reads. Pure; ./boardData collects and zips it. */

export interface BoardArchive {
    board: Board;
    channels: { channel: BoardChannel, messages: BoardMessage[], summary: Record<string, unknown> | null }[];
    notes: MemoryNote[];
    knowledge: KnowledgeDoc[];
    passages: KnowledgeChunk[];
    analyses: DocumentAnalysis[];
    papers: Paper[];
    decisions: DecisionVersion[];
    /** `labels` by who made them, and `final`; empty while the labelling is blind. */
    labelings: { set: Labeling, items: any[], labels: Record<string, any>, extraction?: Extraction }[];
    calculations: CalcVersion[];
    /** Tables the calculations use; `id` is `{entry}_{dataId}`. */
    calcData: { id: string, text: string }[];
    tasks: Record<string, unknown>[];
    schedules: Record<string, unknown>[];
}

/** A name safe as one part of a path inside the archive, on any system. */
export const safeName = (name: string): string =>
    name.normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'file';

/** Gives each name once: "a.md", then "a (2).md". */
export const uniqueNames = () => {
    const used = new Set<string>();
    return (folder: string, name: string): string => {
        const dot = name.lastIndexOf('.');
        const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
        let path = `${folder}${stem}${ext}`;
        for (let n = 2; used.has(path.toLowerCase()); n++) path = `${folder}${stem} (${n})${ext}`;
        used.add(path.toLowerCase());
        return path;
    };
};

/** Search vectors mean nothing outside; tool server addresses can carry access keys. */
const PRIVATE = new Set(['embedding', 'embeddingModel', 'toolServerUrl', 'toolServerUrls']);
const json = (value: unknown): string => JSON.stringify(value, (key, v) => PRIVATE.has(key) ? undefined : v, 2);

const when = (ms: number | undefined): string => ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '';

/** Every text file of the archive; `files` says where each attachment went, by its key. */
export const archiveTexts = (a: BoardArchive, files: Map<string, string>, missing: string[], now: number): Record<string, string> => {
    const out: Record<string, string> = {};
    const unique = uniqueNames();

    for (const { channel, messages, summary } of a.channels) {
        const name = safeName(channel.name);
        out[unique('channels/', `${name}.md`)] = [`# ${channel.name}`, ...messages.map(m => [
            `**${m.authorName}** · ${when(m.timestamp)}${m.threadId ? ' · ↳' : ''}`,
            portableDiagrams(m.content),
            ...(m.papers ?? []).map(p => `- ${p.title}${p.doi ? ` (https://doi.org/${p.doi})` : ''}`),
            ...(m.attachments ?? []).map(f => `📎 ${f.name}${files.has(f.key) ? ` → ${files.get(f.key)}` : ''}`)
        ].join('\n'))].join('\n\n') + '\n';
        out[unique('data/channels/', `${name}.json`)] = json({ channel, summary, messages });
    }
    for (const d of a.knowledge) {
        const passages = a.passages.filter(p => p.docId === d.id).sort((x, y) => x.index - y.index);
        out[unique('knowledge/', `${safeName(d.title)}.md`)] = [`# ${d.title}`,
            ...passages.map(p => `§${p.index}${p.page ? `, p. ${p.page}` : ''}\n${p.text}`)].join('\n\n') + '\n';
    }
    for (const x of a.analyses) {
        out[unique('analyses/', `${safeName(x.title)}.md`)] = [`# ${x.title}`, x.summary, ...x.findings.map(f =>
            `- ${f.kind}: ${f.text} (${f.refs.map(n => `§${n}`).join(', ')})${f.quote ? `\n  «${f.quote}»${f.page ? `, p. ${f.page}` : ''}` : ''}`),
        `AI: ${x.model}, ${when(x.createdAt)}`].join('\n\n') + '\n';
    }
    if (a.notes.length) out['notes.md'] = `# ${a.board.name}\n\n${a.notes.map(n => `- ${n.text} (${n.author}, ${when(n.createdAt)})`).join('\n')}\n`;
    if (a.decisions.length) out['decisions.md'] = [`# ${a.board.name}`, ...byEntry(a.decisions).map(versions => versions.map((v, i) => [
        `${i ? '###' : '##'} v${v.version} · ${when(v.at)} · ${v.byName}${v.withdrawn ? ' · withdrawn' : ''}`,
        ...FIELDS.filter(f => v[f]).map(f => `**${f}:** ${portableDiagrams(v[f])}`)
    ].join('\n\n')).join('\n\n'))].join('\n\n') + '\n';
    out['data/decisions.json'] = json(a.decisions);
    for (const { set, items, labels, extraction } of a.labelings) {
        const [first, second] = set.raters.map(r => labels[r]);
        if (!first || !second) continue;
        if (isScreen(set)) out[unique('reviews/', `${safeName(set.title)} - ${set.screen.stage}.csv`)] = `\ufeff${screenCsv(set, items, first, second, labels.final ?? {})}`;
        if (isScreen(set) && extraction?.columns) out[unique('reviews/', `${safeName(set.title)} - data.csv`)] = `\ufeff${extractionCsv(extraction.columns, items,
            resultOf(first, second, labels.final ?? {}).finals.flatMap((c, i) => c === INCLUDE ? [i] : []), extraction.rows)}`;
        if (!isScreen(set)) out[unique('labelings/', `${safeName(set.title)}.csv`)] = `\ufeff${toCsv(set, items, first, second, labels.final ?? {})}`;
    }
    out['data/labelings.json'] = json(a.labelings);
    const tables = new Map<string, string>(), charts = new Map<CalcVersion, string>();
    for (const [last, ...earlier] of byCalculation(a.calculations)) {
        for (const v of [last, ...earlier].reverse()) {
            const id = `${v.entry}_${v.dataId}`, text = a.calcData.find(d => d.id === id)?.text;
            const chart = chartFrom(v.chart);
            if (chart && text !== undefined) try {
                const svg = chartSvg(chart, tableOf(text), 'en'), path = unique('calculations/', `${safeName(v.title)} - v${v.version}.svg`);
                out[path] = svg;
                charts.set(v, path);
            } catch { /* The choice of columns is still in data/calculations.json. */ }
            if (text === undefined || tables.has(id)) continue;
            tables.set(id, unique('calculations/', `${safeName(v.title)} - v${v.version}.csv`));
            out[tables.get(id)!] = `\ufeff${text}`;
        }
    }
    if (a.calculations.length) out['calculations.md'] = [`# ${a.board.name}`, ...byCalculation(a.calculations).map(versions => versions.map((v, i) => [
        `${i ? '###' : '##'} ${v.title}`, `v${v.version} · ${when(v.at)} · ${v.byName}`, `\`${v.formula}\` = ${v.result}`,
        ...(v.stated ? [`stated: ${v.stated}`] : []),
        ...(v.dataId ? [`data: ${tables.get(`${v.entry}_${v.dataId}`) ?? 'missing'} (SHA-256 ${v.dataId})`] : []),
        ...(charts.has(v) ? [`chart: ${charts.get(v)}`] : []),
        ...Object.values(v.checks).map(c => `- repeated by ${c.name}, ${when(c.at)}: ${c.result}`), ...(v.note ? [v.note] : [])
    ].join('\n\n')).join('\n\n'))].join('\n\n') + '\n';
    out['data/calculations.json'] = json(a.calculations);
    if (a.papers.length) out['papers.bib'] = toBibtex(a.papers);
    out['data/papers.json'] = json(a.papers);
    out['data/board.json'] = json(a.board);
    out['data/notes.json'] = json(a.notes);
    out['data/knowledge.json'] = json({ documents: a.knowledge, passages: a.passages });
    out['data/analyses.json'] = json(a.analyses);
    out['data/tasks.json'] = json(a.tasks);
    out['data/schedules.json'] = json(a.schedules);
    out['data/about.json'] = json({
        board: a.board.name, exportedAt: new Date(now).toISOString(), format: 1,
        messages: a.channels.reduce((n, c) => n + c.messages.length, 0), files: files.size, filesNotIncluded: missing
    });
    return out;
};
