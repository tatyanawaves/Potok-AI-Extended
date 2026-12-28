import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DiagramError, MAX_ARROWS, MAX_DIAGRAM, MAX_STEPS, mermaidOf } from '../services/diagramCore';
import { pngOf, take } from '../services/pictureFile';

/**
 * A diagram written as text, drawn by Mermaid. The library is fetched when
 * the first diagram appears. The drawing is shown as an image, so nothing in
 * it can run, load anything or change the page.
 */

const TEXT = {
    en: {
        alt: 'Diagram', large: 'Enlarge', close: 'Close', source: 'Text', file: 'diagram', failed: 'The picture could not be made', wrong: 'The diagram is not finished or has a mistake', line: 'line', offline: 'The diagram could not be loaded. Check the connection.',
        problems: { empty: 'The diagram is empty', steps: `More than ${MAX_STEPS} steps`, arrows: `More than ${MAX_ARROWS} arrows`, arrow: 'An arrow needs a step on both sides' }, long: `The diagram is longer than ${MAX_DIAGRAM} characters`
    },
    ru: {
        alt: 'Схема', large: 'Увеличить', close: 'Закрыть', source: 'Текст', file: 'схема', failed: 'Не удалось создать картинку', wrong: 'Схема не закончена или в ней ошибка', line: 'строка', offline: 'Не удалось загрузить схему. Проверьте связь.',
        problems: { empty: 'Схема пустая', steps: `Шагов больше ${MAX_STEPS}`, arrows: `Стрелок больше ${MAX_ARROWS}`, arrow: 'У стрелки должен быть шаг с обеих сторон' }, long: `Схема длиннее ${MAX_DIAGRAM} знаков`
    },
    kk: {
        alt: 'Сызба', large: 'Үлкейту', close: 'Жабу', source: 'Мәтін', file: 'сызба', failed: 'Сурет жасалмады', wrong: 'Сызба аяқталмаған немесе қатесі бар', line: 'жол', offline: 'Сызба жүктелмеді. Байланысты тексеріңіз.',
        problems: { empty: 'Сызба бос', steps: `Қадам саны ${MAX_STEPS}-тан көп`, arrows: `Көрсеткі саны ${MAX_ARROWS}-ден көп`, arrow: 'Көрсеткінің екі жағында да қадам болуы керек' }, long: `Сызба ${MAX_DIAGRAM} таңбадан ұзын`
    }
};
const wordsNow = () => TEXT[document.documentElement.lang as keyof typeof TEXT] ?? TEXT.ru;

type Mermaid = typeof import('mermaid')['default'];
let loading: Promise<Mermaid> | null = null;
const load = () => loading ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, theme: 'neutral',
        // A font every device has: the image cannot use the page's.
        fontFamily: 'Arial, Helvetica, sans-serif', maxTextSize: MAX_DIAGRAM * 4, maxEdges: 300, 
        flowchart: { wrappingWidth: 320 }, gantt: { useWidth: 760, fontSize: 14, sectionFontSize: 14, barHeight: 24, topPadding: 50, leftPadding: 130 }
    });
    return mermaid;
}, e => { loading = null; throw e; });

export interface Picture { svg: string; src: string; width: number; height: number }

/** Mermaid's drawing as a file that stands on its own: well formed, with a size and a white ground. */
const standalone = (drawn: string): Picture => {
    const svg = new DOMParser().parseFromString(drawn, 'text/html').querySelector('svg');
    const [x, y, w, h] = (svg?.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    if (!svg || !(w > 0) || !(h > 0)) throw new Error('size');
    const width = Math.ceil(w), height = Math.ceil(h);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.removeAttribute('style');
    // In a label of several lines Mermaid leaves the codes of signs such as quotes standing.
    const letters = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
    while (letters.nextNode()) {
        const node = letters.currentNode;
        if (node.parentElement?.tagName.toLowerCase() !== 'style') node.nodeValue = node.nodeValue!.replace(/&#(\d{2,7});/g, (code, n) => Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : code);
    }
    const ground = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [k, v] of Object.entries({ x, y, width: w, height: h, style: 'fill:#fff;stroke:none' })) ground.setAttribute(k, String(v));
    svg.prepend(ground);
    const text = new XMLSerializer().serializeToString(svg);
    return { svg: text, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`, width, height };
};

/** Kinds that tell their parts apart by colour alone: the grey theme leaves some of them nearly white. */
const COLOURED = /^(?:mindmap|timeline|journey|kanban|pie|sankey|gitGraph)/;
const SOFT = ['#bfdbfe', '#fde68a', '#bbf7d0', '#fbcfe8', '#ddd6fe', '#fed7aa', '#a5f3fc', '#e2e8f0'];
const COLOURS = `%%{init: ${JSON.stringify({
    theme: 'base', themeVariables: {
        primaryColor: '#e2e8f0', lineColor: '#475569', git0: '#334155', gitBranchLabel0: '#ffffff',
        ...Object.fromEntries(SOFT.flatMap((c, i) => [[`cScale${i}`, c], [`cScaleLabel${i}`, '#111827'], [`pie${i + 1}`, c]]))
    }
})}}%%`;

let count = 0;
const drawn = new Map<string, Picture>();
const draw = async (code: string): Promise<Picture> => {
    const known = drawn.get(code);
    if (known) return known;
    const picture = standalone((await (await load()).render(`diagram-${++count}`, COLOURED.test(code) ? COLOURS + code : code)).svg);
    if (drawn.size >= 60) drawn.delete(drawn.keys().next().value!);
    drawn.set(code, picture);
    return picture;
};

/** `of` is the text the state speaks of. */
export interface DiagramState { picture?: Picture; problem?: string; of?: string }

/** Draws the text a moment after it stops changing. Until then the last state stays. */
export const useDiagram = (text: string, lang = '', wait = 0): DiagramState => {
    const [state, setState] = useState<DiagramState>(() => {
        try { return { picture: drawn.get(mermaidOf(text, lang)), of: text }; } catch { return {}; }
    });
    useEffect(() => {
        let gone = false;
        const timer = setTimeout(async () => {
            const t = wordsNow();
            let engine = false;
            try {
                if (text.length > MAX_DIAGRAM) throw new Error(t.long);
                const code = mermaidOf(text, lang);
                await load();
                engine = true;
                const picture = await draw(code);
                if (!gone) setState({ picture, of: text });
            } catch (e) {
                const said = e instanceof Error ? e.message : String(e);
                const line = /on line (\d+)/.exec(said)?.[1];
                const problem = e instanceof DiagramError ? `${t.problems[e.problem]}${e.line ? ` (${t.line} ${e.line})` : ''}`
                    : said === t.long ? said : engine ? `${t.wrong}${line ? ` (${t.line} ${line})` : ''}` : t.offline;
                if (!gone) setState({ problem, of: text });
            }
        }, wait);
        return () => { gone = true; clearTimeout(timer); };
    }, [text, lang, wait]);
    return state;
};

/** Shrinks to its place, but not so far that the words cannot be read: then it scrolls sideways. */
export const DiagramImage: React.FC<{ picture: Picture, alt: string, full?: boolean }> = ({ picture, alt, full }) => (
    <img src={picture.src} alt={alt} width={picture.width} height={picture.height} className="block mx-auto"
        style={{ height: 'auto', maxWidth: full ? 'none' : `max(100%, ${Math.round(picture.width * 0.7)}px)` }} />
);

export const Diagram: React.FC<{ text: string, lang: string }> = React.memo(({ text, lang }) => {
    const { picture, problem } = useDiagram(text, lang);
    const [large, setLarge] = useState(false);
    const [source, setSource] = useState(false);
    const [error, setError] = useState('');
    const t = wordsNow();
    const words = <pre className="my-1.5 rounded-md bg-black/60 border border-slate-800 px-3 py-2 text-xs font-mono text-slate-200 whitespace-pre-wrap break-words overflow-x-auto">{text}</pre>;
    useEffect(() => {
        if (!large) return;
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setLarge(false); } };
        window.addEventListener('keydown', key, true);
        return () => window.removeEventListener('keydown', key, true);
    }, [large]);
    if (!picture) return <>{words}{problem && <span role="status" className="block text-xs text-amber-300">{problem}</span>}</>;
    const alt = `${t.alt}: ${text}`, button = 'text-indigo-300 hover:underline';
    return (
        <figure className="my-1.5 space-y-1.5 whitespace-normal">
            <button type="button" onClick={() => setLarge(true)} title={t.large} className="block w-full rounded-lg bg-white p-2 overflow-x-auto cursor-zoom-in">
                <DiagramImage picture={picture} alt={alt} />
            </button>
            <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <button type="button" onClick={() => setLarge(true)} className={button}>{t.large}</button>
                <button type="button" onClick={() => take(new Blob([picture.svg], { type: 'image/svg+xml' }), `${t.file}.svg`)} className={button}>SVG</button>
                <button type="button" onClick={() => { setError(''); pngOf(picture.svg).then(b => take(b, `${t.file}.png`), () => setError(t.failed)); }} className={button}>PNG</button>
                <button type="button" aria-expanded={source} onClick={() => setSource(!source)} className={button}>{t.source}</button>
                {error && <span role="alert" className="text-rose-300">{error}</span>}
            </figcaption>
            {source && words}
            {large && createPortal(
                <div className="fixed inset-0 z-[120] flex flex-col bg-black/80 p-3 gap-2" role="dialog" aria-modal="true" aria-label={t.alt}>
                    <button type="button" autoFocus onClick={() => setLarge(false)} className="self-end px-3 py-2 rounded-lg bg-slate-800 text-white text-sm">{t.close} ✕</button>
                    <div className="flex-1 min-h-0 overflow-auto rounded-lg bg-white p-3"><DiagramImage picture={picture} alt={alt} full /></div>
                </div>, document.body)}
        </figure>
    );
});
