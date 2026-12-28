import React from 'react';
import { CITATION } from '../services/knowledgeCore';

export type Segment =
    | { kind: 'text'; text: string }
    | { kind: 'code'; text: string }
    | { kind: 'bold'; text: string }
    | { kind: 'block'; text: string; lang: string };

const FENCE = /```([\w+-]*)[^\S\n]*\n?([\s\S]*?)(?:\n?```|$)/g;
const INLINE = /`([^`\n]+)`|\*\*([^*\n]+?)\*\*/g;

const inline = (text: string): Segment[] => {
    const out: Segment[] = [];
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
        if (m.index! > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
        out.push(m[1] !== undefined ? { kind: 'code', text: m[1] } : { kind: 'bold', text: m[2] });
        last = m.index! + m[0].length;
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
        out.push({ kind: 'block', lang: m[1], text: m[2].replace(/\n$/, '') });
        last = m.index! + m[0].length;
        if (text[last] === '\n') last++;
    }
    if (last < text.length) out.push(...inline(text.slice(last)));
    return out;
};

/** The same text with its markup taken out, on one line: for previews such as a conversation list. */
export const plainText = (text: string): string =>
    parseRichText(text).map(s => s.text).join(' ').replace(/\s+/g, ' ').trim();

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
            if (s.kind === 'code') return <code key={i} className="rounded bg-slate-800/80 px-1 py-px text-[0.9em] font-mono text-cyan-200">{s.text}</code>;
            if (s.kind === 'bold') return <strong key={i} className="font-semibold text-slate-100">{s.text}</strong>;
            return <React.Fragment key={i}>{onCite ? withCitations(s.text, { onCite, missing }) : s.text}</React.Fragment>;
        })}
    </>
);
