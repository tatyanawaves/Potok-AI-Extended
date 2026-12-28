import { describe, it, expect } from 'vitest';
import { parseRichText, plainText } from '../components/RichText';

describe('parseRichText', () => {
    it('keeps plain text as is', () => {
        expect(parseRichText('привет\nмир')).toEqual([{ kind: 'text', text: 'привет\nмир' }]);
    });

    it('finds bold and inline code', () => {
        expect(parseRichText('= **6765**, файл `a.py`')).toEqual([
            { kind: 'text', text: '= ' },
            { kind: 'bold', text: '6765' },
            { kind: 'text', text: ', файл ' },
            { kind: 'code', text: 'a.py' },
        ]);
    });

    it('turns fences into blocks without the fence lines', () => {
        expect(parseRichText('Вывод:\n\n```python\nprint(1)\n```\nГотово')).toEqual([
            { kind: 'text', text: 'Вывод:\n' },
            { kind: 'block', lang: 'python', text: 'print(1)' },
            { kind: 'text', text: 'Готово' },
        ]);
    });

    it('closes an unterminated fence at the end', () => {
        expect(parseRichText('```\nx = 1')).toEqual([{ kind: 'block', lang: '', text: 'x = 1' }]);
    });

    it('leaves markup inside a block alone', () => {
        expect(parseRichText('```\n**a** `b`\n```')).toEqual([{ kind: 'block', lang: '', text: '**a** `b`' }]);
    });

    const kinds = (text: string) => parseRichText(text).map(s => s.kind === 'math' ? `${s.display ? 'D' : 'M'}:${s.text}` : `${s.kind}:${s.text}`);
    it('finds formulas in every notation', () => {
        expect(kinds('Среднее $\\bar{x}$, а $n$ = 5')).toEqual(['text:Среднее ', 'M:\\bar{x}', 'text:, а ', 'M:n', 'text: = 5']);
        expect(kinds('$$\na\n+b$$')).toEqual(['D:a\n+b']);
        expect(kinds('\\(a_1\\) и \\[b\\]')).toEqual(['M:a_1', 'text: и ', 'D:b']);
        expect(kinds('```math\nx^2\n```')).toEqual(['D:x^2']);
        expect(kinds('$p<0.05$, $f(x)$, $12$.')).toEqual(['M:p<0.05', 'text:, ', 'M:f(x)', 'text:, ', 'M:12', 'text:.']);
        expect(kinds('так:\n$$x$$\n\nгде')).toEqual(['text:так:', 'D:x', 'text:\nгде']);
        expect(kinds('$a$b$')).toEqual(['text:$a$b$']);
    });
    it('leaves prices, shell variables and code alone', () => {
        for (const text of ['от $5 до $10', '$5-$10', 'US$5 или 10$ сразу', '$5 или 10$', '$HOME/$USER', 'cp $A_1 $B_2', '$ x^2 $', '$HOME$', 'a $1 = b $2', '$$', '$$$'])
            expect(parseRichText(text), text).toEqual([{ kind: 'text', text }]);
        expect(kinds('`$x^2$`')).toEqual(['code:$x^2$']);
        expect(kinds('$5 за **обед** и `чай` 10$')).toEqual(['text:$5 за ', 'bold:обед', 'text: и ', 'code:чай', 'text: 10$']);
    });
    it('keeps a formula as typed in a one-line preview', () => {
        expect(plainText('см. $x^2$')).toBe('см. $x^2$');
    });

    it('leaves stray asterisks as text', () => {
        expect(parseRichText('2 * 3 * 4')).toEqual([{ kind: 'text', text: '2 * 3 * 4' }]);
    });
});
