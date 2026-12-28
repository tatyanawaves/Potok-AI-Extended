import { describe, expect, it } from 'vitest';
import { DiagramError, MAX_ARROWS, MAX_STEPS, diagramAt, fenced, isMermaid, mermaidOf, portableDiagrams } from '../services/diagramCore';
import { parseRichText } from '../components/RichText';
import { DIAGRAM_SAMPLES } from '../components/DiagramPane';

const problemOf = (text: string) => { try { mermaidOf(text); } catch (e) { return e instanceof DiagramError ? `${e.problem}${e.line || ''}` : String(e); } return null; };

describe('diagrams from text', () => {
    it('turns lines into arrows, one step for one name', () => {
        expect(mermaidOf('Сбор -> Хватает?\nХватает? → сбор: нет\nХватает? => Отчёт --> Архив: да')).toBe([
            'flowchart TD', 's0["Сбор"]', 's1{"Хватает?"}', 's2["Отчёт"]', 's3["Архив"]',
            's0 --> s1', 's1 -->|"нет"| s0', 's1 --> s2', 's2 -->|"да"| s3'].join('\n'));
    });
    it('goes sideways after a first line of only an arrow, and keeps lone steps', () => {
        expect(mermaidOf('→\nА')).toBe('flowchart LR\ns0["А"]');
        expect(mermaidOf('Прочитаны полные тексты (n = 30)')).toContain('["Прочитаны полные тексты<br/>(n = 30)"]');
        expect(mermaidOf('Опрос в 10:30 -> Б')).toContain('s0["Опрос в 10:30"]');
    });
    it('lets nothing typed become markup or a list', () => {
        const code = mermaidOf('1. "a" <img src=x> -> `b`; click s0 "https://x"\n- c -> *d*');
        expect(code).not.toMatch(/[<>*`](?!\|)(?<!-->)/);
        expect(code).toContain('["#49;. #34;a#34; #60;img src=x#62;"]');
        expect(code).toContain('["#45; c"]');
    });
    it('says what is wrong and where', () => {
        expect(problemOf('  ')).toBe('empty');
        expect(problemOf('→')).toBe('empty');
        expect(problemOf('А -> Б\nБ ->')).toBe('arrow2');
        expect(problemOf(Array.from({ length: MAX_STEPS + 1 }, (_, i) => `ш${i}`).join('\n'))).toBe('steps');
        expect(problemOf('А -> Б\n'.repeat(MAX_ARROWS + 1))).toBe('arrows');
    });
    it('tells Mermaid from ordinary words', () => {
        for (const text of ['flowchart LR\nA-->B', 'graph TD; A-->B', 'sequenceDiagram\nA->>B: x', 'pie title X', '%% note\nmindmap\n  a', 'stateDiagram-v2\n[*] --> a', '---\ntitle: x\n---\ngantt\n']) expect(isMermaid(text), text).toBe(true);
        for (const text of ['graph -> table', 'Timeline -> b', 'timeline -> b', 'block', 'График -> б'].filter(t => t !== 'block')) expect(isMermaid(text), text).toBe(false);
    });
    it('leaves out settings written into the text', () => {
        expect(mermaidOf('---\nconfig:\n  securityLevel: loose\n---\n%%{init: {"themeCSS": "x"}}%%\npie\n"a": 1')).toBe('pie\n"a": 1');
        expect(mermaidOf('%%{init: {}}%%\nflowchart TD\n%%{init: {}', 'mermaid')).toBe('flowchart TD');
    });
    it('is shown when its end has come, and is text until then', () => {
        expect(parseRichText('до\n```diagram\nА -> Б\n```\nпосле').map(s => s.kind)).toEqual(['text', 'diagram', 'text']);
        expect(parseRichText('```mermaid\npie\n```')[0].kind).toBe('diagram');
        expect(parseRichText('```mermaid\nflowchart')[0].kind).toBe('block');
        expect(parseRichText('```js\nA\n```')[0].kind).toBe('block');
    });
    it('is taken up again from the cursor or a selection', () => {
        const text = `до\n${fenced('А -> Б')}\nпосле`, at = text.indexOf('->');
        expect(diagramAt(text, at, at)?.text).toBe('А -> Б');
        expect(diagramAt(text, 0, text.length)).toMatchObject({ start: 3, end: text.length - 6 });
        const end = text.length - 6;
        expect(diagramAt(text, end, end)?.text).toBe('А -> Б');
        expect(diagramAt(text, 1, 1)).toBeNull();
        expect(diagramAt(text, text.length, text.length)).toBeNull();
    });
    it('leaves the service as Mermaid', () => {
        expect(portableDiagrams('x\n```diagram\nА -> Б\n```')).toBe('x\n```mermaid\nflowchart TD\ns0["А"]\ns1["Б"]\ns0 --> s1\n```');
        for (const same of ['```diagram\nА ->\n```', '```mermaid\npie\n```', 'А -> Б']) expect(portableDiagrams(same)).toBe(same);
    });
    it('has ready-made diagrams that are sound in every language', () => {
        const shape = (s: string) => mermaidOf(s).split('\n').filter(l => / -->/.test(l)).map(l => l.replace(/\|.*\|/, '|'));
        for (const samples of DIAGRAM_SAMPLES) {
            for (const name of ['steps', 'papers', 'study'] as const) expect(shape(samples[name]), name).toEqual(shape(DIAGRAM_SAMPLES[0][name]));
            for (const name of ['talk', 'plan', 'map'] as const) expect(isMermaid(samples[name]), name).toBe(true);
        }
    });
});
