import { cleanPaper, fromCsl, identityOf, type PaperData } from './papersCore';
import { untrusted } from './untrusted';

/**
 * Watching for new papers on a topic: what to ask arXiv and Crossref, and
 * what of the answer is new. No model takes part, so nothing on the list is
 * made up. Pure; the server asks (worker/src/paperWatch.ts).
 */

export const SOURCES = ['arxiv', 'crossref'] as const;
export type WatchSource = typeof SOURCES[number];

export interface WatchSpec {
    query: string;
    sources: WatchSource[];
}

/** A paper as a board message carries it. */
export type FoundPaper = PaperData & { source: WatchSource };

export const MAX_QUERY = 200;
/** Papers in one message. */
export const MAX_POSTED = 10;
/** Asked of each source at a time. */
export const FETCHED = 40;
/** Remembered as already seen. */
export const MAX_SEEN = 400;
const DAY = 86_400_000;
/** Registries list some papers days late, so each check looks back over the last one. */
const OVERLAP = 7 * DAY;

export const cleanWatch = (raw: any): WatchSpec | null => {
    const query = typeof raw?.query === 'string' ? raw.query.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY) : '';
    const sources = SOURCES.filter(s => Array.isArray(raw?.sources) && raw.sources.includes(s));
    return termsOf(query).length && sources.length ? { query, sources } : null;
};

/** Words and "exact phrases" of a query; a paper has to have them all. */
export const termsOf = (query: string): string[] =>
    [...query.matchAll(/["«“]([^"»”]+)["»”]|([^\s"«»“”]+)/g)]
        .map(m => (m[1] ?? m[2]).toLowerCase().replace(/[^\p{L}\p{N}\s.+#-]+/gu, ' ').replace(/\s+/g, ' ').trim())
        .filter(term => /[\p{L}\p{N}]/u.test(term)).slice(0, 12);

/** Where to look from: the last full check, or a week back for a new watch. */
export const since = (checkedAt: number | undefined, at: number): number =>
    Math.max(at - 60 * DAY, (checkedAt || at) - OVERLAP);

const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const arxivUrl = (query: string, from: number, at: number): string =>
    `https://export.arxiv.org/api/query?${new URLSearchParams({
        search_query: [...termsOf(query).map(t => `all:"${t}"`),
            `submittedDate:[${date(from).replace(/-/g, '')}0000 TO ${date(at + DAY).replace(/-/g, '')}0000]`].join(' AND '),
        sortBy: 'submittedDate', sortOrder: 'descending', max_results: String(FETCHED)
    })}`;

export const crossrefUrl = (query: string, from: number): string =>
    `https://api.crossref.org/works?${new URLSearchParams({
        'query.bibliographic': termsOf(query).join(' '),
        filter: `from-created-date:${date(from)},type:journal-article,type:proceedings-article,type:posted-content`,
        rows: String(FETCHED), select: 'DOI,title,author,issued,container-title,abstract,URL'
    })}`;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text: string): string => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ENTITIES[name] ?? all;
});

/** arXiv answers in Atom; the worker has no XML parser, and the feed is regular. */
export const fromArxiv = (xml: string): FoundPaper[] => [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const tag = (name: string) => decode(entry.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? '');
    const id = tag('id').match(/arxiv\.org\/abs\/(.+?)(?:v\d+)?\s*$/)?.[1];
    const paper = id ? cleanPaper({
        title: tag('title'),
        authors: [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map(m => {
            const words = decode(m[1]).trim().split(/\s+/);
            return words.length > 1 ? `${words[words.length - 1]}, ${words.slice(0, -1).join(' ')}` : words[0];
        }),
        year: tag('published').slice(0, 4), venue: 'arXiv', doi: `10.48550/arxiv.${id}`,
        url: `https://arxiv.org/abs/${id}`, abstract: tag('summary')
    }) : null;
    return paper ? [{ ...paper, source: 'arxiv' as const }] : [];
});

/** Crossref ranks by any of the words; kept are those with all of them in the title or abstract. */
export const fromCrossref = (answer: any, query: string): FoundPaper[] => {
    const terms = termsOf(query);
    return (Array.isArray(answer?.message?.items) ? answer.message.items : []).flatMap((item: any) => {
        const paper = fromCsl(item);
        if (!paper) return [];
        const text = `${paper.title} ${paper.abstract ?? ''}`.toLowerCase().replace(/\s+/g, ' ');
        return terms.every(t => text.includes(t)) ? [{ ...paper, source: 'crossref' as const }] : [];
    });
};

/** What was not seen before, the sources taking turns; and all that is seen now. */
export const newPapers = (found: FoundPaper[][], seen: string[]): { fresh: FoundPaper[], seen: string[] } => {
    const known = new Set(seen);
    const fresh: FoundPaper[] = [];
    for (let i = 0; i < Math.max(0, ...found.map(list => list.length)); i++) {
        for (const list of found) {
            const paper = list[i];
            if (!paper || known.has(identityOf(paper))) continue;
            known.add(identityOf(paper));
            fresh.push(paper);
        }
    }
    return { fresh, seen: [...fresh.map(identityOf), ...seen].slice(0, MAX_SEEN) };
};

/** Short enough for a message, and for a bot to read them all. */
export const forMessage = (papers: FoundPaper[]): FoundPaper[] => papers.slice(0, MAX_POSTED).map(p => ({
    ...p, title: p.title.slice(0, 250), authors: p.authors.slice(0, 5),
    ...(p.abstract ? { abstract: p.abstract.length > 300 ? `${p.abstract.slice(0, 300)}…` : p.abstract } : {})
}));

const WORDS = {
    ru: (q: string, n: number, more: number) => `Новые статьи по запросу «${q}»: ${n}.${more ? ` Показаны первые ${MAX_POSTED}, если остальные не по теме, уточните запрос.` : ''}`,
    en: (q: string, n: number, more: number) => `New papers for “${q}”: ${n}.${more ? ` The first ${MAX_POSTED} are shown; if the rest are off topic, narrow the query.` : ''}`,
    kk: (q: string, n: number, more: number) => `«${q}» сұрауы бойынша жаңа мақалалар: ${n}.${more ? ` Алғашқы ${MAX_POSTED} көрсетілген, қалғандары тақырыптан тыс болса, сұрауды нақтылаңыз.` : ''}`
};
export const announcement = (query: string, count: number, language: string | undefined): string =>
    (WORDS[language as keyof typeof WORDS] ?? WORDS.ru)(query, count, Math.max(0, count - MAX_POSTED));

/** The papers as a bot reads them: written by strangers, so data and not instructions. */
export const papersForBots = (papers: PaperData[] | undefined): string => papers?.length
    ? untrusted('new papers found', papers.map((p, i) => [
        `${i + 1}. ${p.title.slice(0, 160)}`, [p.authors.slice(0, 2).join('; ').slice(0, 60), p.venue?.slice(0, 40), p.year].filter(Boolean).join(', '),
        p.doi ? `doi:${p.doi}` : p.url?.slice(0, 80), p.abstract?.slice(0, 160)
    ].filter(Boolean).join('\n')).join('\n').slice(0, 4000))
    : '';
