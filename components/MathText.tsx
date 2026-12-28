import React, { useEffect, useState } from 'react';

/**
 * A formula written in LaTeX, typeset by KaTeX. The library is fetched when
 * the first formula appears; until then, and when the formula has a mistake,
 * the text stands as it was typed.
 */

type Katex = typeof import('katex')['default'];
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;
const load = () => loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([m]) => katex = m.default, e => { loading = null; throw e; });

/** One of the two. */
export interface Typeset { html?: string; problem?: string }
export const typeset = (engine: Katex, tex: string, display: boolean): Typeset => {
    try {
        // A decimal comma: LaTeX would put a space after it.
        const html = engine.renderToString(tex.replace(/(\d),(?=\d)/g, '$1{,}'), {
            displayMode: display, throwOnError: true, strict: false, trust: false, maxExpand: 200, maxSize: 20
        });
        return { html };
    } catch (e) { return { problem: (e instanceof Error ? e.message : String(e)).replace(/^KaTeX parse error:\s*/, '') }; }
};

/** The library once it is here, or null. */
export const useKatex = (): Katex | null => {
    const [ready, setReady] = useState<Katex | null>(() => katex);
    useEffect(() => {
        if (ready) return;
        let gone = false;
        load().then(k => { if (!gone) setReady(() => k); }, () => { /* Offline: the source stays readable. */ });
        return () => { gone = true; };
    }, [ready]);
    return ready;
};

export const MathText: React.FC<{ tex: string, display: boolean, source: string }> = React.memo(({ tex, display, source }) => {
    const engine = useKatex();
    const done = engine && typeset(engine, tex, display);
    if (!done?.html) return <code title={done?.problem} className={`font-mono text-[0.9em] ${done ? 'text-amber-300' : ''}`}>{source}</code>;
    // KaTeX escapes what was typed, and `trust: false` leaves out links and raw HTML.
    return display
        ? <span className="block my-1.5 overflow-x-auto overflow-y-hidden py-0.5" dangerouslySetInnerHTML={{ __html: done.html }} />
        : <span dangerouslySetInnerHTML={{ __html: done.html }} />;
});
