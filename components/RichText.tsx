import React from 'react';
import { CITATION } from '../services/knowledgeCore';
import { MathText } from './MathText';
import { Diagram } from './Diagram';
import { MATH, mathOf } from '../services/mathText';

export type Segment =
    | { kind: 'text'; text: string }
    | { kind: 'code'; text: string }
    | { kind: 'bold'; text: string }
    /** LaTeX; `display` stands on a line of its own, `source` is as it was typed. */
    | { kind: 'math'; text: string; display: boolean; source: string }
    /** A diagram as text, in Mermaid or the simple notation. */
    | { kind: 'diagram'; text: string; lang: string }
    | { kind: 'block'; text: string; lang: string };

const FENCE = /```([\w+-]*)[^\S\n]*\n?([\s\S]*?)(?:\n?```|$)/g;
const INLINE = new RegExp(`\`([^\`\\n]+)\`|\\*\\*([^*\\n]+?)\\*\\*|${MATH}`, 'gu');

const inline = (text: string): Segment[] => {
    const out: Segment[] = [];
    let last = 0;
    INLINE.lastIndex = 0;
    for (let m = INLINE.exec(text); m; m = INLINE.exec(text)) {
        const math = m[1] === undefined && m[2] === undefined ? mathOf(m[0]) : null;
        // A price or a shell variable: only its first sign is passed over, for what may follow it.
        if (m[1] === undefined && m[2] === undefined && !math) { INLINE.lastIndex = m.index + 1; continue; }
        if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
        out.push(math ? { kind: 'math', ...math, source: m[0] } : m[1] !== undefined ? { kind: 'code', text: m[1] } : { kind: 'bold', text: m[2] });
        last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
    return out;
};

/** Splits bot-style markdown into fenced blocks, inline code and bold; everything else stays text. */
export const parseRichText = (text: string): Segment[] => {
    const out: Segment[] = [];
    let last = 0;
    for (const m of text.matchAll(FENCE)) {
        if (m.index! > last) out.push(...inline(text.slice(last, m.index).replace(/\n$/, '')));
        const body = m[2].replace(/\n$/, '');
        out.push(m[1] === 'math' ? { kind: 'math', text: body, display: true, source: body }
            // One still being written stays text until its end arrives.
            : (m[1] === 'mermaid' || m[1] === 'diagram') && body.trim() && m[0].length > 6 && m[0].endsWith('```') ? { kind: 'diagram', lang: m[1], text: body }
                : { kind: 'block', lang: m[1], text: body });
        last = m.index! + m[0].length;
        if (text[last] === '\n') last++;
    }
    if (last < text.length) out.push(...inline(text.slice(last)));
    // A formula on its own line is a block: the line breaks around it would show as empty lines.
    const block = (s?: Segment) => s?.kind === 'math' && s.display;
    return out.map((s, i) => s.kind !== 'text' ? s : {
        ...s, text: s.text.replace(block(out[i - 1]) ? /^[^\S\n]*\n/ : /^(?!)/, '').replace(block(out[i + 1]) ? /\n[^\S\n]*$/ : /(?!)$/, '')
    }).filter(s => s.text);
};

/** The same text with its markup taken out, on one line: for previews such as a conversation list. */
export const plainText = (text: string): string =>
    parseRichText(text).map(s => s.kind === 'math' ? s.source : s.text).join(' ').replace(/\s+/g, ' ').trim();

/** What a citation leads to; `missing` says why one leads nowhere, in words. */
interface Citing { onCite?: (title: string, index: number) => void; missing?: (title: string, index: number) => string | null }

/** Plain text in which "[Title §3, p. 12]" can be opened. */
const withCitations = (text: string, { onCite, missing }: Citing) => {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(CITATION)) {
        const gone = missing?.(m[1], Number(m[2]));
        out.push(text.slice(last, m.index), (
            <button key={m.index} type="button" onClick={() => onCite!(m[1], Number(m[2]))}
                className="rounded bg-slate-800/80 px-1 text-indigo-300 hover:bg-slate-700 text-[0.9em] text-left">
                {gone ? <><s className="text-slate-400">{m[0]}</s> <span className="text-amber-300">{gone}</span></> : m[0]}
            </button>
        ));
        last = m.index! + m[0].length;
    }
    return [...out, text.slice(last)];
};

export const RichText: React.FC<{ text: string } & Citing> = ({ text, onCite, missing }) => (
    <>
        {parseRichText(text).map((s, i) => {
            if (s.kind === 'block') return (
                <pre key={i} className="my-1.5 rounded-md bg-black/60 border border-slate-800 px-3 py-2 text-xs font-mono text-slate-200 whitespace-pre-wrap break-words overflow-x-auto">{s.text}</pre>
            );
            if (s.kind === 'diagram') return <Diagram key={i} text={s.text} lang={s.lang} />;
            if (s.kind === 'math') return <MathText key={i} tex={s.text} display={s.display} source={s.source} />;
            if (s.kind === 'code') return <code key={i} className="rounded bg-slate-800/80 px-1 py-px text-[0.9em] font-mono text-cyan-200">{s.text}</code>;
            if (s.kind === 'bold') return <strong key={i} className="font-semibold text-slate-100">{s.text}</strong>;
            return <React.Fragment key={i}>{onCite ? withCitations(s.text, { onCite, missing }) : s.text}</React.Fragment>;
        })}
    </>
);
