import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/src/index';
import { inLanguage, languageOf, tell } from '../worker/src/messages';
import { handleOAuthCallback } from '../worker/src/oauthConnect';
import { say } from '../services/uiMessages';

afterEach(() => vi.unstubAllGlobals());

const env = { FIREBASE_PROJECT_ID: 'demo', ALLOWED_ORIGINS: 'https://app.test' } as any;
const refused = async (language?: string) => {
    const response = await worker.fetch(new Request('https://w.test/keys/status', {
        method: 'POST', headers: language ? { 'Accept-Language': language } : {}
    }), env);
    return ((await response.json()) as any).error as string;
};

describe('the server speaks the language of whoever asked', () => {
    it('reads the language the app names, or the browser', () => {
        expect(['kk', 'en-US,en;q=0.9', 'RU', 'de-DE', '', undefined].map(languageOf)).toEqual(['kk', 'en', 'ru', undefined, undefined, undefined]);
    });

    it('answers people asking at once each in their own', async () => {
        const [kk, en, ru, none] = await Promise.all([refused('kk'), refused('en-GB'), refused('ru'), refused()]);
        expect(kk).toContain('Кіру расталмады');
        expect(en).toContain('sign in again');
        expect(ru).toContain('войдите заново');
        expect(none).toBe(ru);
    });

    it('keeps the language through waiting and through calls to itself', async () => {
        await inLanguage('kk', async () => {
            await new Promise(done => setTimeout(done, 5));
            expect(tell().noFile).toBe('Файл табылмады');
            expect(say().bot.empty).toBe(say('kk').bot.empty);
            expect(await refused()).toContain('Кіру расталмады');
        });
        expect(tell().noFile).toBe('Файл не найден');
    });

    it('has every message in Kazakh and English, with nothing left out of it', () => {
        const all = (l: string) => inLanguage(l, () => Object.entries(tell()).map(([key, value]) =>
            [key, typeof value === 'function' ? (value as (...a: any[]) => string)('A1', 'B2') : value] as const));
        const [ru, en, kk] = ['ru', 'en', 'kk'].map(all);
        ru.forEach(([key, text], i) => {
            expect(en[i][1], key).not.toMatch(/[а-яё]/i);
            if (/[а-яё]/i.test(text)) expect(kk[i][1], key).not.toBe(text);
            for (const given of ['A1', 'B2']) expect([en[i][1].includes(given), kk[i][1].includes(given)], key).toEqual([text.includes(given), text.includes(given)]);
        });
    });

    it('shows the sign-in page in the browser’s language and prints nothing from the address as HTML', async () => {
        const response = await inLanguage('kk', () => handleOAuthCallback(
            new Request('https://w.test/oauth/callback?error=x&error_description=%3Cimg%20src%3Dx%3E'), { CONNECTOR_TOKENS: {} } as any));
        const html = await response.text();
        expect(html).toContain('Кіруден бас тартылды');
        expect(html).not.toContain('<img');
    });
});
