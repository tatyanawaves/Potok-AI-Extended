import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { tableOf, CalcError } from '../services/calcCore';
import { Chart, ChartError, MAX_CHART, MAX_LABEL, chartFrom, chartSvg, chartText, ticksOf } from '../services/chartCore';
import { typeset } from '../components/MathText';

const chart = (more: Partial<Chart>): Chart => ({ kind: 'points', x: 'x', y: 'y', group: '', xLabel: '', yLabel: '', ...more });
const table = tableOf('g;x;y;s\nA;1;2;3\nA;2;4;NA\nB;3;6,5;5\nB;4;8;9\nB;4;10;4');
const titles = (svg: string) => [...svg.matchAll(/<title>(.*?)<\/title>/g)].map(m => m[1]);
const problem = (c: Partial<Chart>, t = table) => { try { chartSvg(chart(c), t); return null; } catch (e) { return e instanceof ChartError ? e.problem : e instanceof CalcError ? `${e.problem} ${e.detail}` : String(e); } };

describe('charts', () => {
    it('chooses round marks that cover the values', () => {
        expect(ticksOf(0, 10).ticks).toEqual([0, 2, 4, 6, 8, 10]);
        expect(ticksOf(0.1, 0.3).ticks).toEqual([0.1, 0.15, 0.2, 0.25, 0.3]);
        expect(ticksOf(-3, 4).ticks).toEqual([-4, -2, 0, 2, 4]);
        for (const [a, b] of [[7, 7], [0, 0], [1e-9, 3e-9], [-1e6, 5]]) {
            const { ticks } = ticksOf(a, b);
            expect(ticks[0]).toBeLessThanOrEqual(a);
            expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(b);
        }
    });

    it('draws a point a row, in groups, and says what was left out', () => {
        const svg = chartSvg(chart({ group: 'g' }), table, 'ru');
        expect(titles(svg)).toEqual(['A: 1; 2', 'A: 2; 4', 'B: 3; 6,5', 'B: 4; 8', 'B: 4; 10']);
        expect(chartSvg(chart({ y: 's' }), table, 'en')).toContain('Rows: 4; left out, no value: 1');
    });

    it('joins means in a line', () => {
        expect(titles(chartSvg(chart({ kind: 'line' }), table, 'en'))).toEqual(['1; 2', '2; 4', '3; 6.5', '4; 9']);
    });

    it('shows means with their 95% interval, from zero', () => {
        const svg = chartSvg(chart({ kind: 'bars', x: 'g' }), tableOf('g;y\nA;2\nA;4\nA;6\nB;7'), 'en');
        // t(0.975, 2) = 4.30265; sd = 2; n = 3.
        expect(titles(svg)).toEqual(['A: 4 ± 4.96828; n = 3', 'B: 7; n = 1']);
        expect(svg).toContain('>0</text>');
    });

    it('counts every value once in a histogram, the left edge included', () => {
        const got = titles(chartSvg(chart({ kind: 'histogram' }), tableOf('x\n0\n1\n2\n2\n3\n4\n10'), 'en'));
        expect(got).toEqual(['0 – 5: 6', '10 – 15: 1']);
        const many = tableOf(`x\n${Array.from({ length: 100 }, (_, i) => (i / 10).toFixed(1)).join('\n')}`);
        const counts = titles(chartSvg(chart({ kind: 'histogram' }), many, 'en')).map(s => Number(s.split(': ')[1]));
        expect(counts).toEqual(Array(5).fill(20));
        // 0.3 / 0.1 falls just short of 3 in a computer.
        const tenths = titles(chartSvg(chart({ kind: 'histogram' }), tableOf(`x\n${Array.from({ length: 200 }, (_, i) => `0.${i % 10}`).join('\n')}`), 'en'));
        expect(tenths.map(s => Number(s.split(': ')[1]))).toEqual(Array(10).fill(20));
        expect(titles(chartSvg(chart({ kind: 'histogram' }), tableOf('x\n5\n5'), 'en')).map(s => s.split(': ')[1])).toEqual(['2']);
    });

    it('draws quartiles as the formulas count them, and far values apart', () => {
        const svg = chartSvg(chart({ kind: 'box', x: '', y: 'y' }), tableOf('y\n1\n2\n3\n4\n5\n30'), 'en');
        expect(titles(svg)).toEqual(['All rows: 3.5 (2.25 – 4.75); n = 6', '30']);
    });

    it('says why there is no chart', () => {
        expect(problem({ x: '' })).toBe('column');
        expect(problem({ x: 'нет' })).toBe('unknown нет');
        expect(problem({ x: 'g' })).toBe('notNumber g, 1: A');
        expect(problem({ group: 'x' })).toBe('groups');
        expect(problem({}, tableOf('x,y\nNA,1'))).toBe('none');
        expect(problem({ kind: 'bars' }, tableOf(`x,y\n${Array.from({ length: 21 }, (_, i) => `${i},1`).join('\n')}`))).toBe('categories');
        expect(problem({}, tableOf(`x,y\n${Array.from({ length: 5001 }, (_, i) => `${i},1`).join('\n')}`))).toBe('points');
    });

    it('lets no markup out of names, in a drawing that is well formed', () => {
        const evil = '<img src=x onerror="a()">&\'';
        const t = { columns: ['x', 'y', evil], rows: [['1', '2', evil], ['2', '3', evil]] };
        for (const narrow of [false, true]) for (const c of [chart({ group: evil, xLabel: evil, yLabel: evil }), chart({ kind: 'bars', x: evil }), chart({ kind: 'box', x: evil })]) {
            const svg = chartSvg(c, t, 'kk', narrow);
            expect(svg).not.toMatch(/<img|onerror="/);
            expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        }
    });

    it('reads back what it stored, within what the rules take', () => {
        const c = chart({ kind: 'box', group: 'g', xLabel: 'Группа' });
        expect(chartFrom(chartText(c))).toEqual({ ...c, group: '' });
        expect([chartFrom(''), chartFrom(undefined), chartFrom('{'), chartFrom('{"kind":"pie"}'), chartText(null)]).toEqual([null, null, null, null, '']);
        expect(chartText(chart({ xLabel: 'я'.repeat(MAX_LABEL), yLabel: 'я'.repeat(MAX_LABEL) })).length).toBeLessThan(MAX_CHART);
    });
});

describe('formulas', () => {
    it('are typeset, or say what is wrong', () => {
        expect(typeset(katex, '\\frac{1}{2}', false).html).toContain('katex');
        expect(typeset(katex, '\\frac{1}', false).problem).toBeTruthy();
        expect(typeset(katex, 'x_{среднее} = 4,33', true).html).toBeTruthy();
    });
    it('cannot bring links or HTML', () => {
        const html = ['\\href{javascript:alert(1)}{x}', '\\text{<img src=x onerror=a()>}', '\\htmlData{a=b}{x}'].map(x => typeset(katex, x, false).html ?? '').join('');
        expect(html).not.toMatch(/<img|<a |href=|data-a/);
    });
});
