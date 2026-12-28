import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { GUIDES, guidesFor } from '../services/guides';
import { GUIDES_EN } from '../services/guidesEn';
import { calculate, tableOf } from '../services/calcCore';
import { GUIDES_KK } from '../services/guidesKk';

const root = path.resolve(__dirname, '..');
const sources = [
    path.join(root, 'App.tsx'),
    ...['components', 'components/boards'].flatMap(dir =>
        readdirSync(path.join(root, dir)).filter(f => f.endsWith('.tsx')).map(f => path.join(root, dir, f)))
];

describe('learning guides', () => {
    it('has a guide behind every "?" in the interface', () => {
        const ids = new Set(GUIDES.map(g => g.id));
        const missing = sources.flatMap(file =>
            [...readFileSync(file, 'utf8').matchAll(/<Hint id="([a-z-]+)"/g)]
                .map(m => m[1])
                .filter(id => !ids.has(id))
                .map(id => `${path.basename(file)}: ${id}`));
        expect(missing).toEqual([]);
    }, 30_000);

    it('has unique ids and something to say in each guide', () => {
        expect(new Set(GUIDES.map(g => g.id)).size).toBe(GUIDES.length);
        for (const guide of GUIDES) {
            expect(guide.summary.length, guide.id).toBeGreaterThan(10);
            expect(guide.steps.length, guide.id).toBeGreaterThan(0);
        }
    });

    it('has every guide in English, with the same links and no Russian', () => {
        expect(Object.keys(GUIDES_EN).sort()).toEqual(GUIDES.map(g => g.id).sort());
        for (const guide of guidesFor('en')) {
            const ru = GUIDES.find(g => g.id === guide.id)!;
            expect((guide.links || []).map(l => l.url), guide.id).toEqual((ru.links || []).map(l => l.url));
            expect(JSON.stringify(guide), guide.id).not.toMatch(/[А-Яа-яЁё]/);
        }
        expect(guidesFor('ru')).toBe(GUIDES);
    });

    it('has every guide in Kazakh, complete, with the same links and nothing left in Russian', () => {
        expect(Object.keys(GUIDES_KK).sort()).toEqual(GUIDES.map(g => g.id).sort());
        for (const guide of guidesFor('kk')) {
            const ru = GUIDES.find(g => g.id === guide.id)!;
            expect(guide.steps.length, guide.id).toBe(ru.steps.length);
            expect((guide.notes || []).length, guide.id).toBe((ru.notes || []).length);
            expect((guide.links || []).map(l => l.url), guide.id).toEqual((ru.links || []).map(l => l.url));
            // Names such as "Google Cloud Run" are the same in both.
            const same = [guide.summary, ...guide.steps, ...(guide.notes || [])]
                .filter(text => [ru.summary, ...ru.steps, ...(ru.notes || [])].includes(text));
            expect(same, guide.id).toEqual([]);
            for (const text of [guide.summary, ...guide.steps, ...(guide.notes || [])]) expect(text, guide.id).toMatch(/[әғқңөұүһі]/i);
        }
    });

    it('shows a formula that works, in every language', () => {
        for (const language of ['ru', 'en', 'kk']) {
            const step = guidesFor(language).find(g => g.id === 'calculations')!.steps[1];
            const [formula, value, group] = step.match(/mean\(\[(.+?)\], (\S+) = "A"\)/)!;
            expect(calculate(formula, tableOf(`${value},${group}\n2,A\n4,A\n9,B`)).value, language).toBe(3);
        }
    });
});
