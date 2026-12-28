import { describe, expect, it } from 'vitest';
import { agreementOf, categoriesOf, decodeText, finalOf, problemWith, readTable, toCsv } from '../services/labelingCore';

const repeat = (pairs: [number, number, number][]) => {
    const all = pairs.flatMap(([a, b, n]) => Array.from({ length: n }, () => [a, b]));
    return [all.map(p => p[0]), all.map(p => p[1])] as const;
};

describe('blind labelling', () => {
    it('counts kappa as in the textbook example', () => {
        // 20 yes/yes, 5 yes/no, 10 no/yes, 15 no/no: 0.7 observed, 0.5 by chance.
        const a = agreementOf(...repeat([[0, 0, 20], [0, 1, 5], [1, 0, 10], [1, 1, 15]]), 2);
        expect(a).toMatchObject({ n: 50, same: 35, observed: 0.7, expected: 0.5, table: [[20, 5], [10, 15]] });
        expect(a.kappa).toBeCloseTo(0.4, 10);
        expect(a.interval![0]).toBeCloseTo(0.146, 3);
        expect(a.interval![1]).toBeCloseTo(0.654, 3);
    });

    it('handles the edges of agreement', () => {
        expect(agreementOf([0, 1, 2], [0, 1, 2], 3)).toMatchObject({ kappa: 1, interval: null });
        expect(agreementOf([0, 1], [1, 0], 2).kappa).toBe(-1);
        expect(agreementOf([1, 1, 1], [1, 1, 1], 2)).toMatchObject({ observed: 1, kappa: null, interval: null });
        expect(agreementOf([0, 0], [0, 1], 2).kappa).toBe(0);
        expect(agreementOf([], [], 2)).toMatchObject({ n: 0, kappa: null });
        expect(agreementOf([0, -1], [0, 0], 2).n).toBe(1);
    });

    it('reads tables', () => {
        expect(readTable('\ufeffid;text\r\n1;"a; ""b""\nc"\r\n\r\n2; d ')).toEqual([['id', 'text'], ['1', 'a; "b"\nc'], ['2', 'd']]);
        expect(readTable('a,b\n1,5" pipe')).toEqual([['a', 'b'], ['1', '5" pipe']]);
        expect(readTable('one\ntwo')).toEqual([['one'], ['two']]);
        expect(readTable('')).toEqual([]);
        expect(decodeText(new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]).buffer)).toBe('Привет');
        expect(decodeText(new TextEncoder().encode('Привет').buffer as ArrayBuffer)).toBe('Привет');
    });

    it('checks a set and exports it', () => {
        expect(categoriesOf(' да \n\nнет\nда')).toEqual(['да', 'нет']);
        expect([problemWith([]), problemWith(['x']), problemWith(Array(501).fill('x')), problemWith(['x'.repeat(3001)]), problemWith(Array(400).fill('ж'.repeat(1500)))])
            .toEqual(['none', null, 'many', 'long', 'big']);
        expect(finalOf(0, [0], [1], {})).toBe(-1);
        const set = { categories: ['да', 'нет'], raterNames: ['A', 'B'] } as any;
        expect(toCsv(set, ['a "b"', 'c'], [0, 0], [0, 1], {})).toBe('n,text,A,B,final\r\n1,"a ""b""",да,да,да\r\n2,c,да,нет,\r\n');
    });
});
