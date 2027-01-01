import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
vi.mock('../services/kaggle', () => ({ kaggleStatus: async () => ({ connected: true }) }));
import KaggleRequest from '../components/boards/KaggleRequest';

const show = (check: any, more: object = {}) => renderToStaticMarkup(createElement(KaggleRequest, { bot: 'B', args: { title: 'x', code: 'print(1)', machine: 'cpu' }, check, ...more }));

it('says openly whether the code was tried, in each language', () => {
    const ok = { problems: [], reviewed: true };
    expect(show({ ...ok, trial: 'passed' })).toContain('дошёл до конца');
    expect(show({ ...ok, trial: 'nokey' })).toContain('ключ E2B');
    expect(show({ ...ok, trial: 'unfinished' })).toContain('не успел');
    for (const check of [ok, { ...ok, trial: 'unavailable' }]) expect(show(check)).toContain('Пробного прогона не было');
    expect(show({ ...ok, trial: 'nobudget' })).toContain('не осталось запросов');
    expect(show({ ...ok, trial: 'onkaggle' })).toContain('только на Kaggle');
    expect(show({ ...ok, trial: 'unavailable', why: 'E2B: 401' })).toContain('Причина: E2B: 401');
    const silent = show({ ...ok, trial: 'unavailable', down: ['https://a.org/t.csv'] });
    expect([silent.includes('не смог открыть данные'), silent.includes('https://a.org/t.csv')]).toEqual([true, true]);
    expect(show(ok)).not.toContain('не смог открыть данные');
    const failed = show({ problems: ['Пробный прогон остановился с ошибкой: X'], reviewed: true, trial: 'failed' });
    expect([failed.includes('остановился с ошибкой: X'), failed.includes('Пробного прогона не было')]).toEqual([true, false]);
    expect(show(ok, { language: 'en' })).toContain('no trial run');
    expect(show(ok, { language: 'kk' })).toContain('болған жоқ');
});
it('names the time to answer only where there is one', () => {
    expect([show(undefined, { timed: true }).includes('4 минуты'), show(undefined).includes('4 минуты')]).toEqual([true, false]);
});
