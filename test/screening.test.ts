import { describe, expect, it } from 'vitest';
import { parseLibrary, withoutDuplicates, type PaperData } from '../services/papersCore';
import { flowOf, inParts, joinParts, mergeRecords, prismaSvg, resultOf, screenCsv, type ScreenSet } from '../services/screeningCore';

const p = (title: string, more: Partial<PaperData> = {}): PaperData => ({ title, authors: [], ...more });
const words = Object.fromEntries(['identified', 'removed', 'duplicates', 'screened', 'excluded', 'sought', 'noText', 'assessed', 'excludedText', 'included', 'studies'].map(k => [k, k])) as any;
const set = { count: 4, categories: ['in', 'out'], raterNames: ['A', 'B'],
    screen: { stage: 1, judge: '', judgeName: '', sources: [{ name: 'Pub<Med>', count: 4 }, { name: 'Scopus', count: 2 }], duplicates: 2, reasons: ['topic', 'design'] } } as unknown as ScreenSet;

describe('screening', () => {
    it('merges sources like the library does, and keeps the fuller record', () => {
        const a = [p('Deep Learning', { doi: '10.1/a' }), p('Other', { year: 2020 }), p('Other', { year: 2021 }), p('…')];
        const b = [p('Deep learning.', { doi: '10.1/a', abstract: 'text' }), p('other', { year: 2020, doi: '10.1/o' }), p('Deep learning', { doi: '10.1/b' }), p('X', { doi: '10.1/o' })];
        const merged = mergeRecords([a, b]);
        expect(merged.records.map(r => [r.title, r.doi])).toEqual([['Deep Learning', '10.1/a'], ['Other', '10.1/o'], ['Other', undefined], ['…', undefined], ['Deep learning', '10.1/b']]);
        expect(merged.records[0].abstract).toBe('text');
        expect(merged.duplicates).toBe(3);
        expect(merged.records.length + merged.duplicates).toBe(8);
        expect(withoutDuplicates([...a, ...b], []).fresh).toHaveLength(6);
        expect(a[0].abstract).toBeUndefined();
    });

    it('is quick on a large search', () => {
        const many = Array.from({ length: 6000 }, (_, i) => p(`Paper number ${i % 2000}`, i % 2 ? { doi: `10.1/${i % 2000}` } : {}));
        const start = Date.now();
        expect(mergeRecords([many]).records).toHaveLength(2000);
        expect(Date.now() - start).toBeLessThan(1500);
    });

    it('reads PubMed', () => {
        const text = 'PMID- 123\nTI  - A long title that\n      goes on.\nFAU - Smith, John\nAU  - Smith J\nFAU - Ли, Вэй\nDP  - 2024 Jan 5\nJT  - The Journal\nLID - S1 [pii]\nLID - 10.1000/ABC [doi]\nAB  - Words\n      more.\n\nPMID- 124\nTI  - Second\n';
        expect(parseLibrary(text)).toEqual([
            { title: 'A long title that goes on.', authors: ['Smith, John', 'Ли, Вэй'], year: 2024, venue: 'The Journal', doi: '10.1000/abc', url: 'https://pubmed.ncbi.nlm.nih.gov/123/', abstract: 'Words more.' },
            { title: 'Second', authors: [], url: 'https://pubmed.ncbi.nlm.nih.gov/124/' }
        ]);
    });

    it('splits and joins what is stored', () => {
        const items = Array.from({ length: 1500 }, (_, i) => `${i} ${'ж'.repeat(500)}`);
        const parts = inParts(items, 100_000);
        expect(parts.length).toBeGreaterThan(11);
        expect(parts.every(part => new TextEncoder().encode(JSON.stringify(part)).length <= 100_000)).toBe(true);
        expect(joinParts(parts.map((part, i) => ({ id: `items${i || ''}`, items: part })).reverse())).toEqual(items);
    });

    it('fills the diagram only with settled numbers', () => {
        const open = resultOf([0, 0, 0, 1], [0, 0, 1, 1], {});
        expect(open).toMatchObject({ finals: [0, 0, -1, 1], unsettled: 1 });
        expect(flowOf(set, null, null)).toMatchObject({ screened: 4, excluded: null, included: null });
        expect(flowOf(set, open, null)).toMatchObject({ excluded: null, sought: null });
        const one = resultOf([0, 0, 0, 1], [0, 0, 1, 1], { 2: 0 });
        expect(flowOf(set, one, null)).toMatchObject({ excluded: 1, sought: 3, noText: null, included: null });
        // Two ways to exclude agree on "exclude", yet the reason is still to settle.
        const two = resultOf([0, 1, 2], [0, 1, 3], {});
        expect(two.unsettled).toBe(1);
        expect(two.agreement.kappa).toBe(1);
        const flow = flowOf(set, one, resultOf([0, 1, 2], [0, 1, 3], { 2: 3 }));
        expect(flow).toMatchObject({ sought: 3, noText: 1, assessed: 2, included: 1, reasons: [{ name: 'topic', count: 0 }, { name: 'design', count: 1 }] });
        expect(flow.assessed).toBe(flow.included! + flow.reasons!.reduce((n, r) => n + r.count, 0));
        expect(flowOf(set, resultOf([1, 1], [1, 1], {}), null)).toMatchObject({ sought: 0, included: 0 });

        const svg = prismaSvg(flow, words);
        for (const text of ['identified: 6', 'Pub&#60;Med&#62;: 4', 'duplicates: 2', 'sought: 3', 'design: 1', 'included: 1']) expect(svg).toContain(text);
        expect(svg).not.toContain('topic');
        expect(prismaSvg(flowOf(set, null, null), words)).toContain('included: …');
        expect(svg).not.toContain('studies');
        expect(prismaSvg({ ...flow, studies: 1 }, words)).toContain('studies: 1');
    });

    it('exports decisions', () => {
        expect(screenCsv(set, [p('A, b', { authors: ['X, Y'], year: 2020 })], [0], [1], { 0: 1 }))
            .toBe('n,title,authors,year,venue,doi,A,B,final\r\n1,"A, b","X, Y",2020,,,in,out,out\r\n');
    });
});
