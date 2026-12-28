import React, { useMemo, useState } from 'react';
import { CalcError, Table, summaryOf } from '../../services/calcCore';
import { CHART_KINDS, Chart, ChartError, ChartKind, MAX_LABEL, chartSvg, chartWords, needs } from '../../services/chartCore';

/** A chart of a calculation's table: choosing its columns, seeing it, taking it away as a file. */

const TEXT = {
    en: {
        heading: 'Chart', none: 'No chart', kinds: { points: 'Points', line: 'Line', bars: 'Bars: means', histogram: 'Histogram', box: 'Box plot' },
        x: 'Horizontal (x)', y: 'Vertical (y)', category: 'Categories', value: 'Value', group: 'Colour by group', all: 'no groups', choose: 'choose', xLabel: 'Text under the x axis', yLabel: 'Text beside the y axis',
        only: 'Only need a chart? Leave the formula empty: the number of rows, count(), will be saved with it.', download: 'Download', failed: 'The picture could not be made'
    },
    ru: {
        heading: 'График', none: 'Без графика', kinds: { points: 'Точки', line: 'Линия', bars: 'Столбики: средние', histogram: 'Гистограмма', box: 'Ящик с усами' },
        x: 'По горизонтали (x)', y: 'По вертикали (y)', category: 'Категории', value: 'Значение', group: 'Цвет по группе', all: 'без групп', choose: 'выберите', xLabel: 'Подпись оси x', yLabel: 'Подпись оси y',
        only: 'Нужен только график? Оставьте формулу пустой: вместе с ним сохранится число строк, count().', download: 'Скачать', failed: 'Не удалось создать картинку'
    },
    kk: {
        heading: 'График', none: 'Графиксіз', kinds: { points: 'Нүктелер', line: 'Сызық', bars: 'Бағандар: орташа мән', histogram: 'Гистограмма', box: 'Мұртты жәшік' },
        x: 'Көлденеңінен (x)', y: 'Тігінен (y)', category: 'Санаттар', value: 'Мән', group: 'Топ бойынша түс', all: 'топсыз', choose: 'таңдаңыз', xLabel: 'x осінің жазуы', yLabel: 'y осінің жазуы',
        only: 'Тек график керек пе? Формуланы бос қалдырыңыз: графикпен бірге жол саны, count(), сақталады.', download: 'Жүктеу', failed: 'Сурет жасалмады'
    }
};
const wordsOf = (language?: string) => TEXT[language as keyof typeof TEXT] ?? TEXT.ru;

/** `narrow` is the same chart for a phone; files are always made from `svg`. */
export type Drawn = { svg?: string, narrow?: string, problem?: string };
/** Draws, or says in words why it cannot. `explain` words the problems shared with formulas. */
export const drawChart = (chart: Chart, table: Table, language: string | undefined, explain: (e: unknown) => string): Drawn => {
    try { return { svg: chartSvg(chart, table, language), narrow: chartSvg(chart, table, language, true) }; } catch (e) {
        return { problem: e instanceof ChartError ? chartWords(language).problems[e.problem] : e instanceof CalcError ? explain(e) : wordsOf(language).failed };
    }
};

const take = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** Three times the size on screen: about 300 dots an inch at a column's width. */
const pngOf = async (svg: string): Promise<Blob> => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width * 3, height: image.height * 3 });
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('png')), 'image/png'));
    } finally { URL.revokeObjectURL(url); }
};

export const ChartPicture: React.FC<{ drawn: Drawn, name: string, language?: string }> = ({ drawn, name, language }) => {
    const t = wordsOf(language);
    const [error, setError] = useState('');
    if (!drawn.svg) return drawn.problem ? <p role="status" className="text-amber-300 break-words">{drawn.problem}</p> : null;
    const { svg } = drawn;
    const button = 'text-indigo-300 hover:underline';
    return (
        <figure className="space-y-1.5">
            {/* chartSvg escapes every name and label it is given. */}
            {[[svg, 'hidden sm:block'], [drawn.narrow ?? svg, 'sm:hidden']].map(([picture, shown]) => (
                <div key={shown} className={`${shown} rounded-lg overflow-hidden [&>svg]:block [&>svg]:w-full [&>svg]:h-auto`} dangerouslySetInnerHTML={{ __html: picture }} />
            ))}
            <figcaption className="flex gap-4 text-xs">
                <button type="button" onClick={() => take(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`)} className={button}>{t.download} SVG</button>
                <button type="button" onClick={() => { setError(''); pngOf(svg).then(b => take(b, `${name}.png`), () => setError(t.failed)); }} className={button}>{t.download} PNG</button>
                {error && <span role="alert" className="text-rose-300">{error}</span>}
            </figcaption>
        </figure>
    );
};

const field = 'mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200';

export const ChartChoice: React.FC<{ table: Table, chart: Chart | null, onChange: (chart: Chart | null) => void, drawn: Drawn, name: string, language?: string }> = ({ table, chart, onChange, drawn, name, language }) => {
    const t = wordsOf(language);
    const { all, numeric } = useMemo(() => {
        const found = summaryOf(table).filter(c => c.name);
        return { all: found.map(c => c.name), numeric: found.filter(c => c.numbers && !c.other).map(c => c.name) };
    }, [table]);
    const set = (part: Partial<Chart>) => onChange({ ...chart!, ...part });
    const pick = (kind: ChartKind | '') => {
        if (!kind) { onChange(null); return; }
        const across = kind === 'bars' || kind === 'box', fits = across ? all : numeric;
        const words = all.find(c => !numeric.includes(c));
        const keep = (c: string | undefined, list: string[]) => c && list.includes(c) ? c : undefined;
        // A column of categories is seldom one of values, so it is chosen anew between the two.
        const alike = chart && (chart.kind === 'bars' || chart.kind === 'box') === across;
        const x = (alike ? keep(chart.x, fits) : undefined) ?? (across ? words : numeric[0]) ?? '';
        const y = kind === 'histogram' ? '' : (chart?.y !== x ? keep(chart?.y, numeric) : undefined) ?? numeric.find(c => c !== x) ?? '';
        // What was written about another column would be wrong here.
        onChange({ kind, x, y, group: chart?.group ?? '', xLabel: x === chart?.x ? chart.xLabel : '', yLabel: y && y === chart?.y ? chart.yLabel : '' });
    };
    const across = chart?.kind === 'bars' || chart?.kind === 'box';
    const columns = (label: string, value: string, list: string[], empty: string, choose: (v: string) => void) => (
        <label className="block">{label}<select value={value} onChange={e => choose(e.target.value)} className={field}>
            <option value="">{empty}</option>{list.map(c => <option key={c} value={c}>{c}</option>)}{value && !list.includes(value) && <option value={value}>{value}</option>}
        </select></label>
    );
    return (
        <fieldset className="border border-slate-800 rounded-lg p-3 space-y-2 min-w-0">
            <legend className="px-1">{t.heading}</legend>
            <div role="radiogroup" aria-label={t.heading} className="flex flex-wrap gap-1.5">
                {(['', ...CHART_KINDS] as const).map(kind => (
                    <button type="button" key={kind} role="radio" aria-checked={(chart?.kind ?? '') === kind} onClick={() => pick(kind)}
                        className={`px-2.5 py-1.5 rounded-lg border ${(chart?.kind ?? '') === kind ? 'border-indigo-500 bg-indigo-600/30 text-white' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{kind ? t.kinds[kind] : t.none}</button>
                ))}
            </div>
            {chart && (
                <>
                    <div className="grid sm:grid-cols-2 gap-2">
                        {columns(across ? t.category : t.x, chart.x, across ? all : numeric, chart.kind === 'box' ? t.all : t.choose, x => set({ x, xLabel: '' }))}
                        {needs(chart.kind).y && columns(across ? t.value : t.y, chart.y, numeric, t.choose, y => set({ y, yLabel: '' }))}
                        {needs(chart.kind).group && columns(t.group, chart.group, all, t.all, group => set({ group }))}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                        <label className="block">{t.xLabel}<input value={chart.xLabel} maxLength={MAX_LABEL} placeholder={chart.x} onChange={e => set({ xLabel: e.target.value })} className={field} /></label>
                        <label className="block">{t.yLabel}<input value={chart.yLabel} maxLength={MAX_LABEL} placeholder={chart.y} onChange={e => set({ yLabel: e.target.value })} className={field} /></label>
                    </div>
                    <ChartPicture drawn={drawn} name={name} language={language} />
                    <p className="text-slate-500">{t.only}</p>
                </>
            )}
        </fieldset>
    );
};
