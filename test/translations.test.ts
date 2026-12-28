import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { translations } from '../translations';

const root = path.resolve(__dirname, '..');

describe('translations', () => {
    // t.key || 'Русский' hides a missing key: the screen quietly stays Russian.
    it('has a Kazakh and an English text behind every Russian fallback', () => {
        const files = ['App.tsx', ...['components', 'components/boards'].flatMap(dir =>
            readdirSync(path.join(root, dir)).filter(f => f.endsWith('.tsx')).map(f => `${dir}/${f}`))];
        const missing = files.flatMap(file =>
            [...readFileSync(path.join(root, file), 'utf8').matchAll(/\bt(?: as any\))?\.(\w+)\s*\|\|\s*['"`][^'"`]*[А-Яа-яЁё]/g)]
                .flatMap(([, key]) => (['kk', 'en'] as const).filter(l => !(translations as any)[l][key]).map(l => `${file}: ${l}.${key}`)));
        expect(missing).toEqual([]);
    }, 30_000);
});
