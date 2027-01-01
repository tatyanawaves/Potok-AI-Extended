import { afterEach, describe, expect, it, vi } from 'vitest';
import { addressesIn, codeFaults, isUnfinished, readReview, promisesRun } from '../services/kaggleCheck';
import { openAddress, peek } from '../worker/src/kaggle';

afterEach(() => vi.unstubAllGlobals());

const run = (code: string, internet = true) => ({ title: 'x', code, machine: 'cpu' as const, minutes: 30, internet, datasets: [] });
const TASK = 'Данные: https://data.giss.nasa.gov/gistemp/tabledata_v4/GLB.Ts+dSST.csv (пропуски ***) и https://psl.noaa.gov/enso/mei/data/meiv2.data. Сохрани result.png, checks.csv и years.csv.';

describe('code a bot wants to run', () => {
    it('finds the addresses people gave', () => {
        expect(addressesIn(TASK)).toEqual(['https://data.giss.nasa.gov/gistemp/tabledata_v4/GLB.Ts+dSST.csv', 'https://psl.noaa.gov/enso/mei/data/meiv2.data']);
    });
    it('catches code that admits it is a stand-in, hides errors or invents zeros', () => {
        const bad = `u = "https://psl.noaa.gov/enso/mei/data/meiv2.data"
# To simplify, I'll assume mei_vals are monthly
# For now, construct a placeholder monthly MEI
for x in y:
    try:
        a.append(float(x))
    except:
        continue
ann = annual.reindex(years).fillna(0.0)
fig.savefig('result.png'); a.to_csv('checks.csv')`;
        const faults = codeFaults(run(bad, false), TASK, 'ru');
        expect(faults).toHaveLength(5);
        expect(faults.join('\n')).toMatch(/заглушкой.*placeholder.*нулями.*пропускаются.*years\.csv.*интернет/s);
        expect(faults.join('\n')).not.toContain('result.png');
    });
    it('names addresses the task does not have', () => {
        expect(codeFaults(run('get("https://evil.example/x")\n"result.png checks.csv years.csv"'), TASK, 'en')).toEqual(['The code uses addresses the task does not name: evil.example']);
    });
    it('tells code cut short from code that builds its file names', () => {
        expect(isUnfinished('rows = load()\nprint(rows.to_numpy())', TASK)).toBe(true);
        for (const whole of ['fig.savefig(OUT / "result.png")', 'for n in t: t[n].to_csv(f"{n}.csv")', 'with open(p, "w") as f: f.write(x)']) expect(isUnfinished(whole, TASK), whole).toBe(false);
        expect(isUnfinished('print(1)', 'посчитай среднее')).toBe(false);
    });
    it('leaves ordinary code alone', () => {
        expect(codeFaults(run('# mean of a year\nprint(1)  # now print', false), 'посчитай среднее')).toEqual([]);
    });
    it('tells a promised run from talk about runs', () => {
        for (const promise of ['Вызываю расчёт:', 'Следующий вызов kaggle_run начнется с этого кода.', 'Calling kaggle_run with the script.', '```python\nprint(1)\n```']) expect(promisesRun(promise), promise).toBe(true);
        for (const talk of [null, 'Расчёт через kaggle_run отклонён оператором.', 'Я не запускаю расчёт: нет данных.', 'Гипотеза подтверждена.']) expect(promisesRun(talk), String(talk)).toBe(false);
    });
    it('reads a review only when it is one', () => {
        expect(readReview({ problems: [' a\n b ', 5, ''] })).toEqual(['a b']);
        expect([readReview(null), readReview({ ok: true })]).toEqual([null, null]);
    });
});

describe('a look at a data file', () => {
    it('goes only to public https addresses', () => {
        expect(openAddress('https://data.giss.nasa.gov/a.csv')?.hostname).toBe('data.giss.nasa.gov');
        for (const bad of ['http://a.org/x', 'https://127.0.0.1/x', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://localhost/', 'https://u:p@a.org/', 'https://a.org:8443/', 'https://x.internal/', 'file:///etc/passwd', 'x'])
            expect(openAddress(bad), bad).toBeNull();
    });
    it('shows both ends, and follows no redirect inside', async () => {
        const lines = Array.from({ length: 50 }, (_, i) => `row${i}`).join('\r\n');
        vi.stubGlobal('fetch', async (u: string) => u.endsWith('/go') ? new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/' } })
            : u.endsWith('/page') ? new Response('<!DOCTYPE html><p>') : u.endsWith('/none') ? new Response('', { status: 404 }) : new Response(lines));
        const seen = await peek('https://a.org/t.csv');
        expect(seen).toMatch(/^50 lines.*row0\nrow1\n.*row7\n….*row40\n.*row49$/s);
        expect(seen).not.toContain('row20');
        expect(await peek('https://a.org/page')).toContain('web page');
        await expect(peek('https://a.org/go')).rejects.toThrow('public');
        await expect(peek('https://a.org/none')).rejects.toThrow('404');
    });
});
