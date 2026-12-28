import { readTable } from './labelingCore';

/**
 * The board's library of papers: reading DOIs, BibTeX, RIS, CSL JSON, PubMed
 * and CSV (what Zotero, Mendeley and publishers export), and telling two records of
 * one paper. Pure; storage is in ./papers.
 */

export interface PaperData {
    title: string;
    /** "Family, Given", or an organisation as it is. */
    authors: string[];
    year?: number;
    venue?: string;
    doi?: string;
    url?: string;
    abstract?: string;
}

export interface Paper extends PaperData {
    id: string;
    note: string;
    /** Who has read it: account ids. */
    readBy: string[];
    /** A document of the board's knowledge base with its text, or ''. */
    docId: string;
    addedBy: string;
    addedByName: string;
    createdAt: number;
}

export const MAX_PAPERS = 500;
export const MAX_NOTE = 4000;

/** The DOI in a DOI, a link or an arXiv address, lower-case as DOIs compare; null when there is none. */
export const doiOf = (text: string): string | null => {
    let s = text.trim();
    try { s = decodeURIComponent(s); } catch { /* a stray % is not an escape */ }
    const doi = s.match(/\b10\.\d{4,9}\/[^\s"<>?#]+/)?.[0].replace(/[.,;:]+$/, '');
    if (doi) {
        // A closing bracket belongs to the sentence unless it was opened inside.
        const open = (doi.match(/\(/g) || []).length, close = (doi.match(/\)/g) || []).length;
        return (close > open ? doi.replace(/\)+$/, '') : doi).toLowerCase();
    }
    const arxiv = s.match(/(?:arxiv\.org\/(?:abs|pdf|html)\/|^arxiv:\s*)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/i)?.[1];
    return arxiv ? `10.48550/arxiv.${arxiv.toLowerCase()}` : null;
};

const webUrl = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    try {
        const url = new URL(value.trim());
        return /^https?:$/.test(url.protocol) && url.href.length <= 1000 ? url.href : undefined;
    } catch { return undefined; }
};

const yearOf = (value: unknown): number | undefined => {
    const year = Number(String(value ?? '').match(/\b(1[5-9]|20)\d{2}\b/)?.[0]);
    return year || undefined;
};

/** Trimmed to what is stored, with nothing undefined in it; null without a title. */
export const cleanPaper = (raw: { [K in keyof PaperData]?: unknown }): PaperData | null => {
    const text = (value: unknown, max: number) =>
        typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
    const title = text(raw.title, 500);
    if (!title) return null;
    const venue = text(raw.venue, 300), abstract = text(raw.abstract, 5000);
    const doi = typeof raw.doi === 'string' ? doiOf(raw.doi)?.slice(0, 300) : null;
    const year = yearOf(raw.year), url = webUrl(raw.url);
    return {
        title,
        authors: (Array.isArray(raw.authors) ? raw.authors : []).map(a => text(a, 200)
            // Embase and Scopus write "Adler D.G.", with no comma.
            .replace(/^(\p{Lu}[^,.]+) ((?:\p{Lu}\p{Ll}?\.[ -]?)+)$/u, '$1, $2')).filter(Boolean).slice(0, 50),
        ...(year ? { year } : {}), ...(venue ? { venue } : {}), ...(doi ? { doi } : {}),
        ...(url ? { url } : {}), ...(abstract ? { abstract } : {})
    };
};

// --- Telling papers apart ---

export const titleKey = (title: string): string => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The same DOI; or the same title, unless the year or the DOI says otherwise. */
export const samePaper = (a: PaperData, b: PaperData): boolean => {
    if (a.doi && b.doi) return a.doi === b.doi;
    const key = titleKey(a.title);
    return key !== '' && key === titleKey(b.title) && (!a.year || !b.year || a.year === b.year);
};

/** Splits what is new from what the library, or the file itself, already has. */
export const withoutDuplicates = (found: PaperData[], have: PaperData[]): { fresh: PaperData[], duplicates: number } => {
    const fresh: PaperData[] = [];
    for (const paper of found) {
        if (![...have, ...fresh].some(p => samePaper(p, paper))) fresh.push(paper);
    }
    return { fresh, duplicates: found.length - fresh.length };
};

/** What a paper's document id is made from, so two members adding it at once write one record. */
export const identityOf = (paper: PaperData): string =>
    paper.doi ? `doi:${paper.doi}` : `title:${titleKey(paper.title) || paper.title}|${paper.year ?? ''}`;

// --- Formats ---

const first = (value: any): any => Array.isArray(value) ? value[0] : value;

/** CSL JSON, and Crossref's answer, which has nearly the same shape. */
export const fromCsl = (item: any): PaperData | null => item && typeof item === 'object' ? cleanPaper({
    title: first(item.title),
    authors: (Array.isArray(item.author) ? item.author : []).map((a: any) =>
        a?.family ? [[a['non-dropping-particle'], a.family].filter(Boolean).join(' '), a.given].filter(Boolean).join(', ') : a?.literal || a?.name),
    year: item.issued?.['date-parts']?.[0]?.[0] ?? item.issued?.raw ?? item.issued?.literal,
    venue: first(item['container-title']), doi: item.DOI, url: item.URL, abstract: item.abstract
}) : null;

export const fromDataCite = (a: any): PaperData | null => a && typeof a === 'object' ? cleanPaper({
    title: a.titles?.[0]?.title,
    authors: (Array.isArray(a.creators) ? a.creators : []).map((c: any) => c?.name),
    year: a.publicationYear, venue: a.container?.title || a.publisher?.name || a.publisher, doi: a.doi, url: a.url,
    abstract: a.descriptions?.find((d: any) => d?.descriptionType === 'Abstract')?.description
}) : null;

const ACCENTS: Record<string, string> = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', k: '\u0328', r: '\u030a' };
const LETTERS: Record<string, string> = { ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'i', j: 'j' };

const fromLatex = (text: string): string => text
    .replace(/\\(["'`^~=.])\s*(?:\{\s*(?:\\([ij])|(\p{L}))\s*\}|\\([ij])(?![a-zA-Z])|(\p{L}))/gu, (_, mark, a, b, c, d) => (a ?? b ?? c ?? d) + ACCENTS[mark])
    .replace(/\\([cvuHkr])\s*(?:\{\s*(\p{L})\s*\}|\s(\p{L}))/gu, (_, mark, a, b) => (a ?? b) + ACCENTS[mark])
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|[oOlLij])(?![a-zA-Z])\s?(?:\{\})?/g, (_, name) => LETTERS[name])
    .replace(/\\([&%$#_{}])/g, (_, ch) => ch === '{' || ch === '}' ? '' : ch)
    .replace(/\\(?:textit|textbf|emph|textrm|textsc|url|href)\b/g, '')
    .replace(/[{}]/g, '').replace(/---?/g, '–').replace(/~/g, ' ').normalize('NFC').replace(/\s+/g, ' ').trim();

/** Splits on a separator outside braces. */
const splitTop = (text: string, separator: RegExp): string[] => {
    const parts: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') depth--;
        else if (depth === 0) {
            separator.lastIndex = i;
            const m = separator.exec(text);
            if (m) { parts.push(text.slice(start, i)); start = i + m[0].length; i = start - 1; }
        }
    }
    return [...parts, text.slice(start)];
};

const bibName = (raw: string): string => {
    const name = raw.trim();
    if (/^\{[^]*\}$/.test(name) || name.includes(',')) return fromLatex(name);
    const words = splitTop(name, /\s+/y).filter(Boolean);
    if (words.length < 2) return fromLatex(name);
    // "Ludwig van Beethoven": the family name starts at its small-letter word.
    const particle = words.findIndex((w, i) => i > 0 && i < words.length - 1 && /^\p{Ll}/u.test(w));
    const at = particle > 0 ? particle : words.length - 1;
    return fromLatex(`${words.slice(at).join(' ')}, ${words.slice(0, at).join(' ')}`);
};

export const parseBibtex = (text: string): PaperData[] => {
    const papers: PaperData[] = [];
    const strings: Record<string, string> = {};
    const entry = /@\s*([a-zA-Z]+)\s*[{(]/g;
    for (let m = entry.exec(text); m; m = entry.exec(text)) {
        const type = m[1].toLowerCase();
        if (type === 'comment' || type === 'preamble') continue;
        let i = entry.lastIndex;
        const fields: Record<string, string> = {};
        const blank = () => { while (/[\s,]/.test(text[i] ?? '')) i++; };
        if (type !== 'string') { while (i < text.length && !/[,})]/.test(text[i])) i++; }
        for (;;) {
            blank();
            const name = /[\p{L}\p{N}_:.+-]+\s*=\s*/uy;
            name.lastIndex = i;
            const key = name.exec(text);
            if (!key) break;
            i = name.lastIndex;
            let value = '';
            for (;;) {
                if (text[i] === '{' || text[i] === '"') {
                    const quoted = text[i] === '"', from = ++i;
                    let depth = 0;
                    for (; i < text.length; i++) {
                        if (text[i] === '\\') { i++; continue; }
                        if (text[i] === '{') depth++;
                        else if (text[i] === '}') { if (!depth && !quoted) break; depth--; }
                        else if (text[i] === '"' && quoted && !depth) break;
                    }
                    value += text.slice(from, i++);
                } else {
                    const bare = /[^\s,#})]*/y;
                    bare.lastIndex = i;
                    const word = bare.exec(text)![0];
                    i = bare.lastIndex;
                    value += strings[word.toLowerCase()] ?? word;
                }
                const more = /\s*#\s*/y;
                more.lastIndex = i;
                if (!more.exec(text)) break;
                i = more.lastIndex;
            }
            fields[key[0].split('=')[0].trim().toLowerCase()] = value;
        }
        entry.lastIndex = i;
        if (type === 'string') { Object.assign(strings, fields); continue; }
        const plain = (name: string) => fields[name] === undefined ? undefined : fromLatex(fields[name]);
        // Addresses keep "~" and "--", which mean something else in LaTeX text.
        const address = (name: string) => fields[name]?.replace(/\\([&%$#_])/g, '$1').replace(/[{}]/g, '');
        const eprint = /arxiv/i.test(fields.archiveprefix ?? fields.eprinttype ?? '') ? `arxiv:${address('eprint')}` : undefined;
        const paper = cleanPaper({
            title: plain('title'), authors: splitTop(fields.author ?? fields.editor ?? '', /\s+and\s+/iy).map(bibName),
            year: fields.year ?? fields.date, venue: plain('journal') ?? plain('journaltitle') ?? plain('booktitle') ?? plain('publisher'),
            doi: address('doi') ?? eprint, url: address('url'), abstract: plain('abstract')
        });
        if (paper) papers.push(paper);
    }
    return papers;
};

export const parseRis = (text: string): PaperData[] => {
    const papers: PaperData[] = [];
    let f: Record<string, string[]> = {};
    let last = '';
    // A file may end without the last record's "ER".
    for (const line of [...text.split(/\r?\n/), 'ER  - ']) {
        const m = line.match(/^\uFEFF?([A-Z][A-Z0-9])  ?-(?: (.*))?$/);
        if (!m) { if (last && line.trim()) f[last][f[last].length - 1] += ` ${line.trim()}`; continue; }
        if (m[1] === 'ER') {
            const one = (...keys: string[]) => keys.map(k => f[k]?.[0]).find(Boolean);
            const paper = cleanPaper({
                title: one('TI', 'T1', 'CT'), authors: [...(f.AU ?? []), ...(f.A1 ?? [])], year: one('PY', 'Y1', 'DA'),
                venue: one('JO', 'JF', 'T2', 'JA', 'PB'), doi: one('DO'), url: one('UR'), abstract: one('AB', 'N2')
            });
            if (paper) papers.push(paper);
            f = {}; last = '';
        } else { last = m[1]; (f[last] ??= []).push(m[2]?.trim() ?? ''); }
    }
    return papers;
};

/** PubMed's own format (.nbib): "TI  - ", continued on indented lines, records apart by a blank line. */
export const parsePubmed = (text: string): PaperData[] => text.split(/\r?\n\s*\r?\n/).flatMap(record => {
    const f: Record<string, string[]> = {};
    let last = '';
    for (const line of record.split(/\r?\n/)) {
        const m = line.match(/^\uFEFF?([A-Z]{2,4}) *- (.*)$/);
        if (m) { last = m[1]; (f[last] ??= []).push(m[2].trim()); }
        else if (last && line.trim()) f[last][f[last].length - 1] += ` ${line.trim()}`;
    }
    const doi = [...(f.LID ?? []), ...(f.AID ?? [])].find(id => /\[doi\]/.test(id));
    const paper = cleanPaper({
        title: (f.TI ?? f.BTI)?.[0], authors: f.FAU ?? f.AU ?? f.CN ?? [], year: f.DP?.[0], venue: f.JT?.[0] ?? f.TA?.[0], doi,
        url: f.PMID && `https://pubmed.ncbi.nlm.nih.gov/${f.PMID[0]}/`, abstract: f.AB?.[0]
    });
    return paper ? [paper] : [];
});

const COLUMNS: Record<string, RegExp> = {
    title: /^(ti|(article |document )?title)$/, authors: /^(au|authors?|author names?|authors?\(s\))$/,
    year: /^(py|year|(publication|pub) year|year of publication|publication date|date)$/,
    venue: /^(so|source title|publication title|journal\/book|journal( title)?|source|container title)$/,
    doi: /^(di|doi)$/, url: /^(url|link|open url link)$/, abstract: /^(ab|abstract( note)?)$/
};

/** A table with a heading row, as Scopus, Embase, PubMed, Web of Science and Zotero save it. */
export const parsePaperTable = (text: string): PaperData[] => {
    const [head = [], ...rows] = readTable(text);
    const names = head.map(h => h.toLowerCase().trim());
    const at = Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => [key, names.findIndex(n => name.test(n))]));
    if (at.title < 0) return [];
    return rows.flatMap(row => {
        const get = (key: string) => at[key] < 0 ? undefined : row[at[key]];
        const names = get('authors') ?? '';
        const byComma = names.split(/,\s*/);
        const paper = cleanPaper({
            title: get('title'), year: get('year') || get('venue')?.match(/\((\d{4})\)/)?.[1], doi: get('doi'), url: get('url'), abstract: get('abstract'),
            // "Endoscopic Ultrasound (2014) 3:3 (152-160). Date of…"
            venue: get('venue')?.replace(/\s*\(\d{4}\).*$/s, ''),
            // Commas part people only where each piece is a whole name: "Liu R., Adler D.G."
            authors: names.includes(';') || !byComma.every(n => /\S\s+\p{Lu}/u.test(n)) ? names.split(/;\s*/) : byComma
        });
        return paper ? [paper] : [];
    });
};

/** Reads an exported library, telling the format by what is inside. */
export const parseLibrary = (text: string): PaperData[] => {
    const body = text.replace(/^\uFEFF/, '').trim();
    if (/^[[{]/.test(body)) {
        try {
            const data = JSON.parse(body);
            return (Array.isArray(data) ? data : data.items ?? [data]).map(fromCsl).filter((p: PaperData | null): p is PaperData => p !== null);
        } catch { return []; }
    }
    if (/^PMID *- /m.test(body)) return parsePubmed(body);
    if (/^TY  ?-/m.test(body)) return parseRis(body);
    return /^\s*@\s*[a-zA-Z]+\s*[{(]/m.test(body) ? parseBibtex(body) : parsePaperTable(body);
};

/** How many records of the file were left out for having no title; said, so that the counts add up. */
export const skippedIn = (text: string, papers: PaperData[]): number => {
    const body = text.replace(/^\uFEFF/, '').trim();
    const count = (pattern: RegExp) => (body.match(pattern) ?? []).length;
    let total: number;
    if (/^[[{]/.test(body)) {
        try { const data = JSON.parse(body); total = (Array.isArray(data) ? data : data.items ?? [data]).length; } catch { total = 0; }
    } else total = count(/^PMID *- /gm) || count(/^TY  ?-/gm) || count(/^\s*@\s*(?!(?:comment|preamble|string)\b)[a-zA-Z]+\s*[{(]/gim)
        || (papers.length ? readTable(body).length - 1 : 0);
    return Math.max(0, total - papers.length);
};

const toLatex = (text: string): string => text.replace(/[\\{}]/g, '').replace(/([&%$#_])/g, '\\$1');

/** The library as BibTeX, for Zotero, Mendeley or LaTeX. */
export const toBibtex = (papers: PaperData[]): string => {
    const used = new Set<string>();
    return papers.map(p => {
        const base = `${(p.authors[0] ?? 'paper').split(',')[0].normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '') || 'paper'}${p.year ?? ''}`;
        let key = base;
        for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
        used.add(key);
        const fields: [string, string | undefined][] = [
            ['title', `{${toLatex(p.title)}}`],
            // A name without a comma is an organisation: braces keep it whole.
            ['author', p.authors.map(a => a.includes(',') ? toLatex(a) : `{${toLatex(a)}}`).join(' and ') || undefined],
            ['year', p.year ? String(p.year) : undefined], ['journal', p.venue && toLatex(p.venue)],
            ['doi', p.doi?.replace(/[{}\\]/g, '')], ['url', p.url?.replace(/[{}\\]/g, '')], ['abstract', p.abstract && toLatex(p.abstract)]
        ];
        return `@article{${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;
    }).join('\n\n') + '\n';
};
