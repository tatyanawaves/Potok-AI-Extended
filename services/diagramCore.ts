/**
 * Diagrams written as text. Two notations: Mermaid, and a simple one for
 * people, a line for each arrow: "Step -> Next step: caption". A step that
 * ends in "?" is drawn as a decision, a first line of only an arrow turns the
 * diagram sideways. The simple one is translated into Mermaid. Pure.
 */

export const MAX_DIAGRAM = 4000;
export const MAX_STEPS = 60;
export const MAX_ARROWS = 150;

const ARROW = /\s*(?:-{1,2}>|=>|→|⟶)\s*/;
const SIDEWAYS = /^\s*(?:-{1,2}>|=>|→|⟶)\s*$/;
const KINDS = 'flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|journey|quadrantChart|gitGraph|xychart|sankey|block|requirementDiagram|kanban|packet|architecture|radar|treemap|C4Context|C4Container|C4Component';
const MERMAID = new RegExp(`^(?:(?:flowchart|graph)\\s+(?:TB|TD|BT|LR|RL)\\b|(?:${KINDS})(?:-v2|-beta)?(?:\\s+(?!-{1,2}>|=>|→|⟶)|[:;]|$))`);

export type DiagramProblem = 'empty' | 'steps' | 'arrows' | 'arrow';
export class DiagramError extends Error {
    constructor(public problem: DiagramProblem, public line = 0) { super(problem); }
}

/** Settings inside the text (a header between "---", "%%{…}%%") are left out: the look is the service's to choose. */
const bare = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/%%\{[^]*?(?:\}%%|$)/g, '').trimStart().replace(/^---[^\S\n]*\n[^]*?\n---[^\S\n]*(?:\n|$)/, '').trim();

/** Mermaid, judging by the first line that is not a comment. */
export const isMermaid = (text: string): boolean =>
    MERMAID.test(bare(text).split('\n').find(l => l.trim() && !l.trim().startsWith('%%'))?.trim() ?? '');

/** Lines of about this many letters; "n = 100" is not torn apart. */
const wrap = (text: string, width: number): string[] => {
    const lines = [''];
    for (const word of text.replace(/ ([=<>≤≥]) /g, '\u00a0$1\u00a0').split(/ +/)) {
        const last = lines[lines.length - 1];
        if (!last) lines[lines.length - 1] = word;
        else if (last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    }
    return lines.map(line => line.replace(/\u00a0/g, ' '));
};

/** Nothing typed can become markup, a list or a link. */
const label = (text: string, width: number): string => `"${wrap(text, width).map(line => line
    .replace(/[^\p{L}\p{N}\s.,;:!?'%()+=/«»—–-]/gu, c => `#${c.codePointAt(0)};`)
    .replace(/^\d+(?=\.\s)|^[-+](?=\s)/, c => `#${c.codePointAt(0)};${c.slice(1)}`)).join('<br/>')}"`;

const fromSimple = (text: string): string => {
    const ids = new Map<string, string>(), nodes: string[] = [], arrows: string[] = [];
    let sideways = false;
    const step = (name: string) => {
        const key = name.toLowerCase().replace(/\s+/g, ' ');
        const known = ids.get(key);
        if (known) return known;
        if (ids.size >= MAX_STEPS) throw new DiagramError('steps');
        const id = `s${ids.size}`;
        ids.set(key, id);
        nodes.push(name.endsWith('?') ? `${id}{${label(name, 18)}}` : `${id}[${label(name, 28)}]`);
        return id;
    };
    text.split('\n').forEach((raw, at) => {
        const line = raw.trim();
        if (!line) return;
        if (SIDEWAYS.test(line)) { sideways = true; return; }
        const parts = line.split(ARROW);
        if (parts.length === 1) { step(line); return; }
        // The caption belongs to the last arrow of the line.
        const colon = parts[parts.length - 1].lastIndexOf(': ');
        const caption = colon > 0 ? parts[parts.length - 1].slice(colon + 2).trim() : '';
        if (colon > 0) parts[parts.length - 1] = parts[parts.length - 1].slice(0, colon).trim();
        if (parts.some(p => !p.trim())) throw new DiagramError('arrow', at + 1);
        const steps = parts.map(p => step(p.trim()));
        for (let i = 1; i < steps.length; i++) {
            if (arrows.length >= MAX_ARROWS) throw new DiagramError('arrows');
            arrows.push(`${steps[i - 1]} -->${caption && i === steps.length - 1 ? `|${label(caption, 24)}|` : ''} ${steps[i]}`);
        }
    });
    if (!nodes.length) throw new DiagramError('empty');
    return [`flowchart ${sideways ? 'LR' : 'TD'}`, ...nodes, ...arrows].join('\n');
};

/** What is given to Mermaid; throws DiagramError for a mistake in the simple notation. */
export const mermaidOf = (text: string, lang = ''): string => {
    const clean = bare(text);
    if (!clean) throw new DiagramError('empty');
    return lang === 'mermaid' || isMermaid(clean) ? clean : fromSimple(clean);
};

/** As it stands in a message. */
export const fenced = (text: string): string => `\`\`\`${isMermaid(text) ? 'mermaid' : 'diagram'}\n${text.trim().replace(/```/g, "'''")}\n\`\`\``;

const FENCED = /(^|\n)```(mermaid|diagram)[^\S\n]*\n([^]*?)\n?```/g;

/** The diagram the cursor stands in or right after, or the selection touches, to be taken up again. */
export const diagramAt = (value: string, start: number, end: number): { start: number, end: number, text: string } | null => {
    for (const m of value.matchAll(FENCED)) {
        const from = m.index! + m[1].length, to = m.index! + m[0].length;
        if (start === end ? start > from && start <= to : start < to && end > from) return { start: from, end: to, text: m[3] };
    }
    return null;
};

/** The same text with simple diagrams turned into Mermaid, which other programs draw. */
export const portableDiagrams = (text: string): string => text.replace(FENCED, (whole, before, lang, body) => {
    if (lang !== 'diagram') return whole;
    try { return `${before}\`\`\`mermaid\n${mermaidOf(body)}\n\`\`\``; } catch { return whole; }
});
