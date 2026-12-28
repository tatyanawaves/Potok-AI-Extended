import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { translations } from '../translations';
import { dateText } from '../services/dateText';
import { MESSAGES, say } from '../services/uiMessages';
import { describeProviderError, isFatalProviderError } from '../services/llm';
import { replyOrNotice } from '../services/runtime/turn';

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

describe('messages', () => {
    // Every text a message can give, with its arguments filled in.
    const texts = (value: unknown, at = ''): [string, string][] => typeof value === 'function'
        ? [[at, (value as (...a: unknown[]) => string)(...Array.from({ length: value.length }, (_, i) => `<${i}>`))]]
        : typeof value === 'string' ? [[at, value]]
        : Object.entries(value as object).flatMap(([key, v]) => texts(v, `${at}.${key}`));
    const ru = Object.fromEntries(texts(MESSAGES.ru));

    it('are translated, with the same details in each language', () => {
        const details = (text: string) => (text.match(/<\d>|https?:\/\/\S+|openrouter\.ai\S+/g) || []).sort();
        for (const language of ['en', 'kk']) for (const [at, text] of texts(MESSAGES[language])) {
            expect(details(text), `${language}${at}`).toEqual(details(ru[at]));
            if (language === 'en') expect(text, at).not.toMatch(/[А-Яа-яЁё]/);
            else expect(['.feed.name', '.files.mb'].includes(at) || text !== ru[at], at).toBe(true);
        }
    });

    it('stop a task on a used-up limit in every language, and only then', () => {
        for (const { model } of Object.values(MESSAGES)) {
            for (const text of [model.freeLimit, model.privacy, model.potokLimit(300)]) expect(isFatalProviderError(new Error(`HTTP 429: ${text}`)), text).toBe(true);
            for (const text of [model.http429, model.silent(45), model.http400]) expect(isFatalProviderError(new Error(`HTTP 429: ${text}`)), text).toBe(false);
        }
    });

    it('follow the language of the settings, and stay Russian without one', () => {
        expect(describeProviderError({ status: 401, detail: '' }, 'm', 'kk')).toContain(MESSAGES.kk.model.http401);
        expect(describeProviderError({ status: 401, detail: '' }, 'm')).toContain(MESSAGES.ru.model.http401);
        expect(replyOrNotice('', 'en')).toContain(MESSAGES.en.bot.empty);
        expect(say('xx')).toBe(MESSAGES.ru);
    });
});

it('writes a date in words in every language', () => {
    const at = new Date(2027, 0, 4, 20, 5).getTime();
    expect(dateText(at, 'kk', { year: true, time: true })).toBe('2027 жылғы 4 қаңтар, 20:05');
    expect(dateText(at, 'kk')).toBe('4 қаңтар');
    expect(dateText(at, 'ru', { year: true })).toBe('4 января 2027');
    expect(dateText(at, 'en', { year: true })).toBe('4 January 2027');
});
