import { describe, expect, it } from 'vitest';
import { chi2Upper, tCritical } from '../services/statistics';
import { CalcError, agrees, calculate, numberOf, sameResult, summaryOf, tableOf } from '../services/calcCore';

const table = tableOf('id;группа;до;после;пол года\n1;A;10,5;12;1\n2;A;11;;2\n3;B;9;15;3\n4;B;8,5;14;4\n5;B;NA;13;5\n');
const calc = (formula: string, t = table) => calculate(formula, t).value;
const problem = (formula: string, t = table) => { try { calc(formula, t); return null; } catch (e) { return e instanceof CalcError ? `${e.problem} ${e.detail}`.trim() : String(e); } };

describe('calculations', () => {
    it('does arithmetic by the usual rules', () => {
        expect(['2+3*4', '(2+3)*4', '-2^2', '2^3^2', '2^-1', '10-4-3', '8/4/2', '1.5e3', '3 − 1', '2 × 3', '--2'].map(f => calc(f)))
            .toEqual([14, 20, -4, 512, 0.5, 3, 1, 1500, 2, 6, 2]);
        expect(['sqrt(16)', 'abs(-3)', 'round(2.345, 1)', 'log10(1000)', 'ln(exp(2))'].map(f => calc(f))).toEqual([4, 3, 2.3, 3, 2]);
    });

    it('works over rows, with conditions, and says what it used', () => {
        expect(calc('mean(до)')).toBe(9.75);
        expect(calc('mean(до, группа = "A")')).toBe(10.75);
        expect(calc('mean(после - до)')).toBeCloseTo((1.5 + 6 + 5.5) / 3, 12);
        expect(calculate('mean(после - до)', table).used).toEqual([{ name: 'mean', rows: 3, missing: 2 }]);
        expect(calc('sum([пол года], группа = «B» and после > 13)')).toBe(7);
        expect([calc('count()'), calc('count(группа = "A")'), calc('count(до)'), calc('count(до, группа="B")'), calc('distinct(группа)')]).toEqual([5, 2, 4, 2, 2]);
        expect(calc('mean(группа = "A")')).toBe(0.4);
        expect(calc('count(not (группа = "A") or id = 1)')).toBe(4);
        expect(calc('sum((id - mean(id))^2)')).toBe(10);
    });

    it('gives the statistics R gives', () => {
        const t = tableOf('x,y\n2,1\n4,3\n4,2\n4,5\n5,4\n5,6\n7,8\n9,7');
        expect(calc('mean(x)', t)).toBe(5);
        expect(calc('sdp(x)', t)).toBe(2);
        expect(calc('sd(x)', t)).toBeCloseTo(2.13809, 5);
        expect(calc('variance(x)', t)).toBeCloseTo(4.571429, 6);
        expect(calc('se(x)', t)).toBeCloseTo(0.7559289, 7);
        expect([calc('median(x)', t), calc('quantile(x, 0.25)', t), calc('quantile(x; 0.9)', t), calc('min(x)', t), calc('max(x)', t)].map(x => +x.toFixed(6))).toEqual([4.5, 4, 7.6, 2, 9]);
        expect(calc('corr(x, y)', t)).toBeCloseTo(31 / Math.sqrt(32 * 42), 12);
        expect(calc('sum(x)', tableOf('x\n1e16\n1\n1\n-1e16'))).toBe(2);
    });

    it('gives the p-values R gives', () => {
        // R's own examples: sleep, cars, and the table from ?chisq.test.
        const a = [0.7, -1.6, -0.2, -1.2, -0.1, 3.4, 3.7, 0.8, 0, 2], b = [1.9, 0.8, 1.1, 0.1, -0.1, 4.4, 5.5, 1.6, 4.6, 3.4];
        const wide = tableOf(`a,b\n${a.map((x, i) => `${x},${b[i]}`).join('\n')}`), long = tableOf(`x,g\n${[...a.map(x => `${x},1`), ...b.map(x => `${x},2`)].join('\n')}`);
        expect(calc('welch_t(x, g = 1, g = 2)', long)).toBeCloseTo(-1.8608, 4);
        expect(calc('welch_p(x, g = 1, g = 2)', long)).toBeCloseTo(0.07939, 5);
        expect(calc('paired_t(a, b)', wide)).toBeCloseTo(-4.0621, 4);
        expect(calc('paired_p(a, b)', wide)).toBeCloseTo(0.002833, 6);
        expect(calc('ci95(a - b)', wide)).toBeCloseTo(0.8798858, 6);
        const speed = '4 4 7 7 8 9 10 10 10 11 11 12 12 12 12 13 13 13 13 14 14 14 14 15 15 15 16 16 17 17 17 18 18 18 18 19 19 19 20 20 20 20 20 22 23 24 24 24 24 25'.split(' ');
        const dist = '2 10 4 22 16 10 18 26 34 17 28 14 20 24 28 26 34 34 46 26 36 60 80 20 26 54 32 40 32 40 50 42 56 76 84 36 46 68 32 48 52 56 64 66 54 70 92 93 120 85'.split(' ');
        const cars = tableOf(`speed,dist\n${speed.map((s, i) => `${s},${dist[i]}`).join('\n')}`);
        expect([calc('slope(dist, speed)', cars), calc('intercept(dist, speed)', cars), calc('corr(speed, dist)', cars)].map(x => +x.toFixed(4))).toEqual([3.9324, -17.5791, 0.8069]);
        expect(calc('corr_p(speed, dist)', cars) / 1.49e-12).toBeCloseTo(1, 2);
        const votes = [['F', 762, 327, 468], ['M', 484, 239, 477]].flatMap(([sex, ...n]) => n.flatMap((k, i) => Array(k as number).fill(`${sex},${'DIR'[i]}`)));
        expect(calc('chi2(sex, party)', tableOf(`sex,party\n${votes.join('\n')}`))).toBeCloseTo(30.07015, 4);
        expect(calc('chi2_p(sex, party)', tableOf(`sex,party\n${votes.join('\n')}`)) / 2.954e-7).toBeCloseTo(1, 3);
        expect(calculate('welch_p(x, g = 1, g = 2)', long).used.map(u => u.rows)).toEqual([10, 10]);
        expect(problem('welch_p(x, g > 0, g = 2)', long)).toBe('groups 11');
        expect(problem('welch_p(x, g = 1, g = 3)', long)).toBe('noRows');
        expect(problem('welch_p(x, g = 1)', long)).toBe('arguments welch_p');
        expect(problem('chi2(g, g > 0)', long)).toBe('noRows');
        expect(problem('corr_p(a, b, a > 3)', wide)).toBe('noRows');
        expect(tCritical(0.05, 1)).toBeCloseTo(12.7062, 4);
        expect(chi2Upper(3.841459, 1)).toBeCloseTo(0.05, 7);
        expect(chi2Upper(0.5, 10)).toBeCloseTo(0.9999934, 6);
    });

    it('refuses instead of guessing', () => {
        expect(problem('mean(группа)')).toBe('notNumber группа, 1: A');
        expect(problem('mean(цена)')).toBe('unknown цена');
        expect(problem('constructor(1)')).toBe('unknown constructor');
        expect(problem('до + 1')).toBe('column до');
        expect(problem('mean(до, группа = "C")')).toBe('noRows mean');
        expect(problem('sd(до, id = 1)')).toBe('noRows');
        expect(problem('mean(до, id)')).toBe('type');
        expect(problem('mean()')).toBe('arguments mean');
        expect(problem('count(группа > 1)')).toBe('notNumber группа, 1: A');
        expect(problem('quantile(до, 2)')).toBe('arguments quantile');
        for (const bad of ['', '1 +', '(1', '1 2', '1,5', 'mean(до', '$', '1 = 1 = 1', 'x => x']) expect(problem(bad), bad).toMatch(/^syntax/);
        expect(problem('1/0')).toBe('notFinite');
        expect(problem('corr(id, id - id)')).toBe('notFinite');
        expect(() => tableOf('a,a\n1,2')).toThrow(CalcError);
    });

    it('reads numbers as they are written', () => {
        expect(['1.5', '1,5', '1 234,5', '1,234.5', '1.234,5', '1,234,567', '−3', '45%', '1e-3', '.5'].map(numberOf)).toEqual([1.5, 1.5, 1234.5, 1234.5, 1234.5, 1234567, -3, 0.45, 0.001, 0.5]);
        expect(['', 'A', '1 2', '1.2.3', '12-05', '0x10', 'Infinity', '<0.05'].map(numberOf)).toEqual(Array(8).fill(null));
        expect(summaryOf(table)[2]).toEqual({ name: 'до', numbers: 4, missing: 1, other: 0, min: 8.5, max: 11, doubtful: 0, example: '' });
        expect(summaryOf(tableOf('n\n"1,234"\n"2,500"\n"0,125"'))[0]).toMatchObject({ numbers: 3, max: 2.5, doubtful: 2, example: '1,234' });
    });

    it('compares with the number in the text as rounded there', () => {
        expect(agrees('0,42', 0.4249)).toBe(true);
        expect(agrees('0.42', 0.4251)).toBe(false);
        expect(agrees('0.420', 0.4249)).toBe(false);
        expect(agrees('2.35', 2.345)).toBe(true);
        expect(agrees('42%', 0.424)).toBe(true);
        expect(agrees('42.0%', 0.424)).toBe(false);
        expect(agrees('1 235', 1234.6)).toBe(true);
        expect(agrees('1,234,567', 1234567.4)).toBe(true);
        expect(agrees('1,234,567', 1234568)).toBe(false);
        expect(agrees('1.2e-5', 0.0000123)).toBe(true);
        expect(agrees('1.2e-5', 0.0000126)).toBe(false);
        expect(agrees('−1.5', -1.52)).toBe(true);
        expect(agrees('p < 0.05', 0.04)).toBeNull();
        expect(sameResult(0.1 + 0.2, 0.3)).toBe(true);
        expect(sameResult(1, 1.0001)).toBe(false);
    });
});
