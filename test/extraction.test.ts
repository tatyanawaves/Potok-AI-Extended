import { expect, it } from 'vitest';
import { extractionCsv } from '../services/extractionCore';
import { csvOf } from '../services/labelingCore';

it('writes one row per included paper, with where each value stands', () => {
    const papers = [{ title: 'A', authors: ['Li, B', 'Ann, C'], year: 2020, doi: '10.1/a' }, { title: 'B', authors: [] }, { title: 'C', authors: [] }];
    const rows = { r2: { cells: { x: { text: '-0.35 (p < 0.05)', where: 'p. 4' }, gone: { text: 'old', where: '' } }, by: 'u', byName: 'U', at: 1 } };
    expect(extractionCsv([{ id: 'x', name: 'Effect' }], papers, [0, 2], rows))
        .toBe('n,title,authors,year,doi,Effect,Effect (where)\r\n1,A,"Li, B; Ann, C",2020,10.1/a,,\r\n2,C,,,,-0.35 (p < 0.05),p. 4\r\n');
});

it('never lets a text run as a formula, and leaves numbers alone', () => {
    const runs = ['=1+1', '@SUM(A1)', '+SUM(A1)', "-1+cmd|' /C calc'!A0"];
    expect(csvOf(runs.map(r => [r])).split('\r\n').slice(0, 4).every(line => line.startsWith("'"))).toBe(true);
    expect(csvOf([[-0.5, '-0.5', '+3 %', '- none']])).toBe('-0.5,-0.5,+3 %,- none\r\n');
});
