import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AISettings, Board } from '../../types';
import { auth } from '../../services/firebase';
import { safeName } from '../../services/boardExportCore';
import { TableFileError, readTableFile } from '../../services/tableFile';
import {
    CalcCheck, CalcError, CalcProblem, CalcResult, CalcVersion, ENGINE, FUNCTIONS, MAX_DATA_BYTES, MAX_FORMULA, Table,
    agrees, byEntry, calculate, sameResult, summaryOf, tableOf
} from '../../services/calcCore';
import { chartFrom, chartText, type Chart } from '../../services/chartCore';
import { RichText } from '../RichText';
import FormulaButton from '../FormulaButton';
import { ChartChoice, ChartPicture, drawChart } from './ChartBox';
import { deleteCalculation, loadCalcData, recordCheck, saveCalculation, subscribeToCalculations } from '../../services/calculations';
import { Hint } from '../Learning';
import { useConfirm } from '../Confirm';
import { dateText } from '../../services/dateText';

/** Numbers from a paper with the data and formula behind them, for others to repeat. */

const TEXT = {
    en: {
        heading: 'Calculations', button: 'Calculations', close: 'Close', back: 'All calculations', create: 'New calculation', empty: 'No calculations yet.', open: 'Open', failed: 'It did not work',
        hint: 'A number from the text, with its data and formula. Anyone on the board can repeat it. AI takes no part: the formula is worked out by fixed rules. Changes are saved as a new version, and earlier ones stay.',
        title: 'What is calculated', titleEg: 'Mean gain in group A, table 2', stated: 'Number in the text', statedEg: '4.33 or 42%', formula: 'Formula', note: 'Note: source of the data, page, units',
        data: 'Data', file: 'Table from a file (Excel .xlsx, first sheet, or CSV)', paste: 'or paste it, for example from Excel, headings first', drop: 'Remove the data', big: 'The table is larger than 900 KB.', xls: 'The old .xls format is not read. Save the table as .xlsx or CSV.', broken: 'This Excel file could not be read. Save the table as CSV.', rows: (n: number) => `rows: ${n}`,
        column: 'Column', numbers: 'numbers', missing: 'empty', other: 'text', range: 'from–to', doubt: (n: number, eg: string) => `${n} values such as “${eg}” were read with a decimal comma. If the comma separates thousands, remove it.`,
        help: 'How to write a formula', helpText: 'Columns go by name; put a name with spaces in square brackets: [body mass]. A second value after the comma is a condition: only rows that meet it are counted. Compare with = != < > <= >=, join with and, or, not. Empty cells, NA and “-” are left out. Separate arguments with a comma or semicolon, and write decimals in the formula with a point.', functions: 'Functions', tests: 'Tests give two-sided p-values. welch_p(value, group = "A", group = "B"): two groups, variances may differ. paired_p(before, after): the same people twice. corr_p(x, y): correlation. chi2_p(a, b): two columns of categories, without Yates’s correction; unreliable when expected counts are below 5. slope(y, x) and intercept(y, x): a straight line. ci95(x): half the 95% interval of the mean. With _t or without _p you get the statistic itself.',
        result: 'Result', used: (name: string, rows: number, missing: number) => `${name}: ${rows} rows${missing ? `, ${missing} without a value` : ''}`,
        agrees: 'Matches the number in the text', differs: 'Does not match the number in the text', nothing: 'No number to compare with', save: 'Save', saveNext: (n: number) => `Save as version ${n}`, cancel: 'Cancel', leave: 'Close without saving?', leaveYes: 'Close',
        version: 'Version', by: 'by', edit: 'New version', earlier: 'Earlier versions', takeData: 'Download data', show: 'Data', first: (n: number) => `First ${n} rows`,
        repeat: 'Repeat the calculation', same: 'The same result.', notSame: (x: string) => `A different result: ${x}`, repeated: 'Repeated by', nobody: 'No one else has repeated it yet.', own: 'Another person’s repeat is recorded; the author’s is not.',
        means: 'A repeat shows that this formula on this data gives this number. Whether the formula and data are the right ones is for people to judge.', engine: 'The calculation rules have changed since this version was saved.',
        changed: 'The stored table is missing or is not the one used here', remove: 'Delete', sure: 'Delete this calculation with all versions and data? This cannot be undone.',
        problems: { syntax: 'The formula breaks off or has an extra sign', unknown: 'No such column or function', notNumber: 'Not a number', noRows: 'Too few rows with values', column: 'Say what to take of the column, for example mean(…)', arguments: 'Wrong number or value of arguments', notFinite: 'No result, for example division by zero', table: 'Two columns have the same name', type: 'A condition is expected in one place and a value in another', groups: 'A row is in both groups' }
    },
    ru: {
        heading: 'Проверка расчётов', button: 'Расчёты', close: 'Закрыть', back: 'Все расчёты', create: 'Новый расчёт', empty: 'Расчётов пока нет.', open: 'Открыть', failed: 'Не получилось',
        hint: 'Число из текста вместе с данными и формулой. Любой участник доски может его пересчитать. ИИ не участвует: формула считается по постоянным правилам. Правка сохраняется новой версией, прежние остаются.',
        title: 'Что считаем', titleEg: 'Средний прирост в группе A, таблица 2', stated: 'Число в тексте', statedEg: '4,33 или 42%', formula: 'Формула', note: 'Примечание: откуда данные, страница, единицы',
        data: 'Данные', file: 'Таблица из файла (Excel .xlsx, первый лист, или CSV)', paste: 'или вставьте её, например из Excel, вместе с заголовками', drop: 'Убрать данные', big: 'Таблица больше 900 КБ.', xls: 'Старый формат .xls не читается. Сохраните таблицу в .xlsx или CSV.', broken: 'Этот файл Excel не удалось прочитать. Сохраните таблицу в CSV.', rows: (n: number) => `строк: ${n}`,
        column: 'Столбец', numbers: 'чисел', missing: 'пусто', other: 'текст', range: 'от–до', doubt: (n: number, eg: string) => `Значений вроде «${eg}»: ${n}. Запятая прочитана как десятичная. Если она отделяет тысячи, уберите её.`,
        help: 'Как писать формулу', helpText: 'Столбцы пишутся по названию, название с пробелами — в квадратных скобках: [масса тела]. Второе значение после запятой — условие: считаются только подходящие строки. Сравнения: = != < > <= >=, связки: and, or, not. Пустые ячейки, NA и «-» пропускаются. Аргументы разделяйте запятой или точкой с запятой, дробные числа в формуле пишите с точкой.', functions: 'Функции', tests: 'Критерии дают двусторонние p-значения. welch_p(значение, группа = "A", группа = "B"): две группы, дисперсии могут различаться. paired_p(до, после): одни и те же люди дважды. corr_p(x, y): корреляция. chi2_p(a, b): два столбца с категориями, без поправки Йейтса; ненадёжно, если ожидаемые частоты меньше 5. slope(y, x) и intercept(y, x): наклон и сдвиг прямой. ci95(x): половина 95% интервала среднего. С _t или без _p получится сама статистика.',
        result: 'Результат', used: (name: string, rows: number, missing: number) => `${name}: строк ${rows}${missing ? `, без значения ${missing}` : ''}`,
        agrees: 'Совпадает с числом в тексте', differs: 'Не совпадает с числом в тексте', nothing: 'Нет числа для сравнения', save: 'Сохранить', saveNext: (n: number) => `Сохранить как версию ${n}`, cancel: 'Отмена', leave: 'Закрыть и не сохранять?', leaveYes: 'Закрыть',
        version: 'Версия', by: 'автор', edit: 'Новая версия', earlier: 'Прежние версии', takeData: 'Скачать данные', show: 'Данные', first: (n: number) => `Первые ${n} строк`,
        repeat: 'Пересчитать', same: 'Результат тот же.', notSame: (x: string) => `Результат другой: ${x}`, repeated: 'Пересчитали', nobody: 'Никто другой ещё не пересчитывал.', own: 'Записывается пересчёт другого участника, а не автора.',
        means: 'Пересчёт показывает, что эта формула на этих данных даёт это число. Верно ли выбраны формула и данные, решают люди.', engine: 'С сохранения этой версии правила расчёта изменились.',
        changed: 'Сохранённой таблицы нет, или она не та, по которой считали', remove: 'Удалить', sure: 'Удалить этот расчёт со всеми версиями и данными? Вернуть его будет нельзя.',
        problems: { syntax: 'Формула обрывается или в ней лишний знак', unknown: 'Нет такого столбца или функции', notNumber: 'Это не число', noRows: 'Слишком мало строк со значениями', column: 'Укажите, что взять от столбца, например mean(…)', arguments: 'Не то число или значение аргументов', notFinite: 'Результата нет, например из-за деления на ноль', table: 'Два столбца названы одинаково', type: 'Условие и значение перепутаны местами', groups: 'Строка попала в обе группы' }
    },
    kk: {
        heading: 'Есептеулерді тексеру', button: 'Есептеулер', close: 'Жабу', back: 'Барлық есептеу', create: 'Жаңа есептеу', empty: 'Әзірге есептеу жоқ.', open: 'Ашу', failed: 'Орындалмады',
        hint: 'Мәтіндегі сан дерегімен және формуласымен бірге. Тақтаның кез келген қатысушысы қайта есептей алады. ЖИ қатыспайды: формула тұрақты ережемен есептеледі. Түзету жаңа нұсқа болып сақталады, бұрынғылары қалады.',
        title: 'Не есептейміз', titleEg: 'A тобындағы орташа өсім, 2-кесте', stated: 'Мәтіндегі сан', statedEg: '4,33 немесе 42%', formula: 'Формула', note: 'Ескертпе: дерек қайдан, бет, өлшем бірлігі',
        data: 'Деректер', file: 'Файлдан кесте (Excel .xlsx, бірінші парақ, не CSV)', paste: 'немесе тақырыптарымен бірге қойыңыз, мысалы Excel-ден', drop: 'Деректі алып тастау', big: 'Кесте 900 КБ-тан үлкен.', xls: 'Ескі .xls пішімі оқылмайды. Кестені .xlsx не CSV етіп сақтаңыз.', broken: 'Бұл Excel файлын оқу мүмкін болмады. Кестені CSV етіп сақтаңыз.', rows: (n: number) => `жол: ${n}`,
        column: 'Баған', numbers: 'сан', missing: 'бос', other: 'мәтін', range: 'бастап–дейін', doubt: (n: number, eg: string) => `«${eg}» сияқты мәндер: ${n}. Үтір ондық бөлгіш деп оқылды. Мыңдықты бөлсе, оны алып тастаңыз.`,
        help: 'Формуланы қалай жазу керек', helpText: 'Бағандар атауымен жазылады, бос орны бар атау тік жақшаға алынады: [дене салмағы]. Үтірден кейінгі екінші мән — шарт: тек сәйкес жолдар есептеледі. Салыстыру: = != < > <= >=, байланыстыру: and, or, not. Бос ұяшықтар, NA және «-» өткізіледі. Аргументтерді үтірмен не нүктелі үтірмен бөліңіз, формулада бөлшек санды нүктемен жазыңыз.', functions: 'Функциялар', tests: 'Критерийлер екі жақты p-мәнін береді. welch_p(мән, топ = "A", топ = "B"): екі топ, дисперсиялары әртүрлі болуы мүмкін. paired_p(дейін, кейін): бір адамдар екі рет. corr_p(x, y): корреляция. chi2_p(a, b): санаттары бар екі баған, Йейтс түзетуінсіз; күтілетін жиілік 5-тен аз болса, сенімсіз. slope(y, x) және intercept(y, x): түзудің көлбеуі мен ығысуы. ci95(x): орташаның 95% аралығының жартысы. _t қосылса не _p болмаса, статистиканың өзі шығады.',
        result: 'Нәтиже', used: (name: string, rows: number, missing: number) => `${name}: ${rows} жол${missing ? `, мәнсіз ${missing}` : ''}`,
        agrees: 'Мәтіндегі санмен сәйкес', differs: 'Мәтіндегі санмен сәйкес емес', nothing: 'Салыстыратын сан жоқ', save: 'Сақтау', saveNext: (n: number) => `${n}-нұсқа етіп сақтау`, cancel: 'Бас тарту', leave: 'Сақтамай жабу керек пе?', leaveYes: 'Жабу',
        version: 'Нұсқа', by: 'авторы', edit: 'Жаңа нұсқа', earlier: 'Бұрынғы нұсқалар', takeData: 'Деректі жүктеу', show: 'Деректер', first: (n: number) => `Алғашқы ${n} жол`,
        repeat: 'Қайта есептеу', same: 'Нәтиже бірдей.', notSame: (x: string) => `Нәтиже басқа: ${x}`, repeated: 'Қайта есептегендер', nobody: 'Басқа ешкім әлі қайта есептеген жоқ.', own: 'Автордың емес, басқа қатысушының қайта есептеуі жазылады.',
        means: 'Қайта есептеу осы формула осы деректе осы санды беретінін көрсетеді. Формула мен деректің дұрыс таңдалғанын адамдар шешеді.', engine: 'Бұл нұсқа сақталғаннан бері есептеу ережесі өзгерді.',
        changed: 'Сақталған кесте жоқ немесе есептелген кесте емес', remove: 'Жою', sure: 'Бұл есептеуді барлық нұсқасымен және дерегімен жою керек пе? Қайтару мүмкін емес.',
        problems: { syntax: 'Формула үзілген немесе артық таңба бар', unknown: 'Мұндай баған не функция жоқ', notNumber: 'Бұл сан емес', noRows: 'Мәні бар жол тым аз', column: 'Бағаннан не алу керегін көрсетіңіз, мысалы mean(…)', arguments: 'Аргументтердің саны не мәні дұрыс емес', notFinite: 'Нәтиже жоқ, мысалы нөлге бөлу', table: 'Екі бағанның атауы бірдей', type: 'Шарт пен мәннің орны ауысқан', groups: 'Жол екі топқа да кірді' }
    }
};
type Words = typeof TEXT.ru;
const wordsOf = (language?: string): Words => TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
export const tableProblem = (language: string | undefined, e: TableFileError): string => wordsOf(language)[e.problem];
export const calculationsButton = (language?: string): string => wordsOf(language).button;

const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
const main = 'px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200';
const EXAMPLES = ['mean(after - before, group = "A")', 'sd(weight) / mean(weight) * 100', 'count(age >= 18 and sex = "f") / count()', 'welch_p(score, group = "A", group = "B")'];
const SHOWN_ROWS = 20;

const shown = (x: number): string => String(Number(x.toPrecision(10)));
const say = (t: Words, e: unknown): string => e instanceof CalcError
    ? `${t.problems[e.problem as CalcProblem]}${e.detail ? `: ${e.detail}` : ''}` : e instanceof TableFileError ? t[e.problem] : `${t.failed}: ${e instanceof Error ? e.message : e}`;

const Agreement: React.FC<{ t: Words, stated: string, value: number }> = ({ t, stated, value }) => {
    const same = agrees(stated, value);
    return <span className={same === null ? 'text-slate-400' : same ? 'text-emerald-300' : 'text-rose-300'}>
        {same === null ? t.nothing : `${same ? '✓' : '✕'} ${same ? t.agrees : t.differs}: ${stated}`}
    </span>;
};

const Outcome: React.FC<{ t: Words, stated: string, result: CalcResult }> = ({ t, stated, result }) => (
    <div role="status" className="border border-slate-700 rounded-lg p-3 space-y-1">
        <p className="text-base text-white font-bold break-all">{t.result}: {shown(result.value)}</p>
        <p><Agreement t={t} stated={stated} value={result.value} /></p>
        {result.used.map((u, i) => <p key={i} className="text-slate-400">{t.used(u.name, u.rows, u.missing)}</p>)}
    </div>
);

const Columns: React.FC<{ t: Words, table: Table }> = ({ t, table }) => {
    const columns = useMemo(() => summaryOf(table), [table]);
    return (
        <>
            <div className="overflow-x-auto max-h-56">
                <table className="w-full text-left">
                    <thead className="text-slate-500"><tr>{[t.column, t.numbers, t.missing, t.other, t.range].map(h => <th key={h} className="pr-3 font-normal">{h}</th>)}</tr></thead>
                    <tbody>{columns.map((c, i) => (
                        <tr key={i}><td className="pr-3 text-slate-200 break-words">{c.name}</td><td className="pr-3">{c.numbers}</td><td className="pr-3">{c.missing}</td>
                            <td className={`pr-3 ${c.other && c.numbers ? 'text-amber-300' : ''}`}>{c.other}</td><td>{c.numbers ? `${shown(c.min)} – ${shown(c.max)}` : ''}</td></tr>
                    ))}</tbody>
                </table>
            </div>
            {columns.filter(c => c.doubtful).map((c, i) => <p key={i} className="text-amber-300 break-words">{c.name}: {t.doubt(c.doubtful, c.example)}</p>)}
        </>
    );
};

interface Shared { boardId: string; t: Words; name: string; language?: string }

const Edit: React.FC<Shared & { versions?: CalcVersion[], onDirty: (dirty: boolean) => void, onDone: () => void }> = ({ boardId, t, name, language, versions, onDirty, onDone }) => {
    const last = versions?.[0];
    const [title, setTitle] = useState(last?.title ?? '');
    const [stated, setStated] = useState(last?.stated ?? '');
    const [formula, setFormula] = useState(last?.formula ?? '');
    const [note, setNote] = useState(last?.note ?? '');
    const [chart, setChart] = useState<Chart | null>(() => chartFrom(last?.chart));
    const [data, setData] = useState({ text: '', name: '' });
    const [typed, setTyped] = useState('');
    const [loaded, setLoaded] = useState(!last?.dataId);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!last?.dataId) return;
        let gone = false;
        loadCalcData(boardId, last, t.changed).then(text => { if (!gone) setData({ text, name: last.dataName }); }, e => { if (!gone) setError(say(t, e)); })
            .finally(() => { if (!gone) setLoaded(true); });
        return () => { gone = true; };
    }, []);

    const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); onDirty(true); setError(''); };
    const put = (text: string, from: string) => {
        if (new TextEncoder().encode(text).length > MAX_DATA_BYTES) setError(t.big);
        else change(setData)({ text, name: from });
    };
    const read = async (file?: File) => {
        if (!file) return;
        if (file.size > MAX_DATA_BYTES * 2) { setError(t.big); return; }
        try { const { text, name } = await readTableFile(file); put(text, name.slice(0, 120)); } catch (e) { setError(say(t, e)); }
    };

    const table = useMemo(() => { try { return { ...tableOf(data.text), problem: '' }; } catch (e) { return { columns: [], rows: [], problem: say(t, e) }; } }, [data.text]);
    const written = useDeferredValue(formula);
    const drawing = useDeferredValue(chart);
    const drawn = useMemo(() => drawing && data.text && !table.problem ? drawChart(drawing, table, language, e => say(t, e)) : {}, [drawing, table]);
    // A chart alone is kept with the number of its rows.
    const counted = !written.trim() && drawn.svg ? 'count()' : written;
    const work = useMemo((): { result?: CalcResult, problem?: string } => {
        if (!counted.trim() || table.problem) return {};
        try { return { result: calculate(counted, table) }; } catch (e) { return { problem: say(t, e) }; }
    }, [counted, table]);
    const charted = !chart || !data.text || (drawing === chart && Boolean(drawn.svg));
    const ready = loaded && title.trim() && work.result && written === formula && charted;

    const save = async () => {
        setBusy(true);
        try {
            await saveCalculation(boardId, { title: title.trim(), stated: stated.trim(), formula: counted.trim(), note: note.trim(), dataName: data.name, chart: chartText(chart) }, work.result!.value, data.text, name, versions);
            onDone();
        } catch (e) { setError(say(t, e)); setBusy(false); }
    };

    return (
        <form onSubmit={e => { e.preventDefault(); if (ready) save(); }} className="space-y-3 text-xs">
            <label className="block">{t.title}<input value={title} onChange={e => change(setTitle)(e.target.value)} maxLength={200} placeholder={t.titleEg} className={`${field} mt-1`} /></label>
            <label className="block">{t.stated}<input value={stated} onChange={e => change(setStated)(e.target.value)} maxLength={60} placeholder={t.statedEg} className={`${field} mt-1`} /></label>
            <fieldset disabled={!loaded} className="border border-slate-800 rounded-lg p-3 space-y-2 min-w-0">
                <legend className="px-1">{t.data}</legend>
                {data.text ? (
                    <>
                        <p className="break-words">{data.name && `${data.name}, `}{t.rows(table.rows.length)} <button type="button" onClick={() => { setTyped(''); change(setData)({ text: '', name: '' }); }} className="ml-2 text-rose-300 hover:underline">{t.drop}</button></p>
                        {table.problem ? <p role="alert" className="text-rose-300 break-words">{table.problem}</p> : <Columns t={t} table={table} />}
                    </>
                ) : (
                    <>
                        <label className="block">{t.file}<input type="file" accept=".xlsx,.xls,.csv,.tsv,.txt" className="block mt-1 max-w-full" onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} /></label>
                        <label className="block">{t.paste}<textarea rows={3} value={typed} onChange={e => setTyped(e.target.value)} onBlur={() => { if (typed.trim()) put(typed.trimEnd(), ''); }}
                            onPaste={e => { if (typed) return; e.preventDefault(); put(e.clipboardData.getData('text/plain').trimEnd(), ''); }} className={`${field} mt-1`} /></label>
                    </>
                )}
            </fieldset>
            {data.text && !table.problem && <ChartChoice table={table} chart={chart} onChange={change(setChart)} drawn={drawn} name={safeName(title)} language={language} />}
            <label className="block">{t.formula}<textarea value={formula} onChange={e => change(setFormula)(e.target.value)} maxLength={MAX_FORMULA} rows={2} spellCheck={false} placeholder={EXAMPLES[0]} className={`${field} mt-1 font-mono`} /></label>
            <details className="text-slate-400"><summary className="cursor-pointer">{t.help}</summary>
                <p className="mt-1 leading-relaxed">{t.helpText}</p>
                <p className="mt-1 leading-relaxed">{t.functions}: {FUNCTIONS.join(', ')}</p>
                <p className="mt-1 leading-relaxed">{t.tests}</p>
                <ul className="mt-1 font-mono text-slate-300 break-words">{EXAMPLES.map(x => <li key={x}>{x}</li>)}</ul>
            </details>
            {work.problem && <p role="status" className="text-amber-300 break-words">{work.problem}</p>}
            {work.result && <Outcome t={t} stated={stated} result={work.result} />}
            <div><label className="block">{t.note}<textarea id="calculation-note" value={note} onChange={e => change(setNote)(e.target.value)} maxLength={2000} rows={2} className={`${field} mt-1`} /></label>
                <FormulaButton fieldId="calculation-note" value={note} onChange={change(setNote)} maxLength={2000} language={language} /></div>
            {error && <p role="alert" className="text-rose-300 break-words">{error}</p>}
            <div className="flex gap-2">
                <button className={main} disabled={busy || !ready}>{last ? t.saveNext(last.version + 1) : t.save}</button>
                <button type="button" className={plain} disabled={busy} onClick={onDone}>{t.cancel}</button>
            </div>
        </form>
    );
};

const Version: React.FC<Shared & { v: CalcVersion, uid: string, when: (at: number) => string }> = ({ boardId, t, name, language, v, uid, when }) => {
    const [table, setTable] = useState<(Table & { text: string }) | null>(null);
    const [result, setResult] = useState<CalcResult | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const attempt = async (action: () => Promise<void>) => {
        setBusy(true); setError('');
        try { await action(); } catch (e) { setError(say(t, e)); } finally { setBusy(false); }
    };
    const load = async () => {
        if (table) return table;
        const text = await loadCalcData(boardId, v, t.changed);
        const read = { ...tableOf(text), text };
        setTable(read);
        return read;
    };
    const repeat = () => attempt(async () => {
        const now = calculate(v.formula, await load());
        setResult(now);
        if (v.by !== uid) await recordCheck(boardId, v, now.value, name);
    });
    const download = () => attempt(async () => {
        const { text } = await load();
        const url = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: 'text/csv' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: `${safeName(v.title)} - v${v.version}.csv` });
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
    const checks = Object.entries<CalcCheck>(v.checks);
    const chart = useMemo(() => chartFrom(v.chart), [v.chart]);
    // Drawn anew from the stored table, so its data are fetched at once.
    useEffect(() => { if (chart) attempt(async () => { await load(); }); }, []);
    const drawn = useMemo(() => chart && table ? drawChart(chart, table, language, e => say(t, e)) : {}, [chart, table]);
    const [open, setOpen] = useState(false);

    return (
        <div className="border border-slate-700 rounded-xl p-3 space-y-2 text-xs">
            <p className="text-slate-400 break-words">{t.version} {v.version} · {t.by} {v.byName} · {when(v.at)}</p>
            <p className="text-slate-100 break-words">{v.title}</p>
            <p className="font-mono text-slate-200 bg-slate-950 rounded-lg p-2 whitespace-pre-wrap break-words">{v.formula}</p>
            <p className="text-base text-white font-bold break-all">{t.result}: {shown(v.result)}</p>
            <p><Agreement t={t} stated={v.stated} value={v.result} /></p>
            <ChartPicture drawn={drawn} name={`${safeName(v.title)} - v${v.version}`} language={language} />
            {v.note && <div className="whitespace-pre-wrap break-words"><RichText text={v.note} /></div>}
            {v.engine !== ENGINE && <p className="text-amber-300">{t.engine}</p>}
            <div className="flex flex-wrap gap-2">
                <button onClick={repeat} disabled={busy} className={main}>{t.repeat}</button>
                {v.dataId && <button onClick={() => attempt(async () => { await load(); setOpen(true); })} disabled={busy || open} className={plain}>{t.show}{v.dataName && `: ${v.dataName}`}</button>}
                {v.dataId && <button onClick={download} disabled={busy} className={plain}>{t.takeData}</button>}
            </div>
            {error && <p role="alert" className="text-rose-300 break-words">{error}</p>}
            {result && <p role="status" className={sameResult(result.value, v.result) ? 'text-emerald-300' : 'text-rose-300'}>
                {sameResult(result.value, v.result) ? t.same : t.notSame(shown(result.value))} {result.used.map(u => t.used(u.name, u.rows, u.missing)).join('; ')}
            </p>}
            {result && v.by === uid && <p className="text-slate-500">{t.own}</p>}
            {(open || result) && table && table.columns.length > 0 && (
                <div className="space-y-2">
                    <Columns t={t} table={table} />
                    <p className="text-slate-500">{table.rows.length > SHOWN_ROWS ? t.first(SHOWN_ROWS) : t.rows(table.rows.length)}</p>
                    <div className="overflow-x-auto max-h-64">
                        <table className="text-left">
                            <thead><tr>{table.columns.map((c, i) => <th key={i} className="pr-4 text-slate-300 whitespace-nowrap">{c}</th>)}</tr></thead>
                            <tbody>{table.rows.slice(0, SHOWN_ROWS).map((r, i) => <tr key={i}>{table.columns.map((_, j) => <td key={j} className="pr-4 whitespace-nowrap">{r[j]}</td>)}</tr>)}</tbody>
                        </table>
                    </div>
                </div>
            )}
            {checks.length ? (
                <div><p className="text-slate-400">{t.repeated}:</p>
                    <ul>{checks.map(([id, c]) => <li key={id} className={`break-words ${sameResult(c.result, v.result) ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {sameResult(c.result, v.result) ? '✓' : '✕'} {c.name}, {when(c.at)}{sameResult(c.result, v.result) ? '' : ` · ${t.notSame(shown(c.result))}`}
                    </li>)}</ul></div>
            ) : <p className="text-slate-500">{t.nobody}</p>}
        </div>
    );
};

const Calculations: React.FC<{ board: Board, settings: AISettings, onClose: () => void }> = ({ board, settings, onClose }) => {
    const t = wordsOf(settings.language);
    const confirm = useConfirm();
    const boardId = board.id!;
    const uid = auth.currentUser?.uid ?? '';
    const [versions, setVersions] = useState<CalcVersion[] | null>(null);
    const [view, setView] = useState<{ entry?: string, edit?: boolean }>({});
    const [dirty, setDirty] = useState(false);
    /** Earlier versions fetch their tables only when looked at. */
    const [earlier, setEarlier] = useState(false);
    const [error, setError] = useState('');
    const fail = useCallback((e: unknown) => setError(say(t, e)), [t]);

    useEffect(() => subscribeToCalculations(boardId, setVersions, fail), [boardId]);
    const entries = useMemo(() => byEntry(versions ?? []), [versions]);
    const opened = entries.find(e => e[0].entry === view.entry);

    const show = (next: typeof view) => { setError(''); setDirty(false); setEarlier(false); setView(next); };
    const mayLeave = async () => !dirty || await confirm({ message: t.leave, confirmLabel: t.leaveYes, danger: true });
    const remove = async (entry: string) => {
        if (!(await confirm({ message: t.sure, confirmLabel: t.remove, danger: true }))) return;
        setError('');
        try { await deleteCalculation(boardId, entry); } catch (e) { fail(e); }
    };
    const when = (at: number) => dateText(at, settings.language, { year: true, time: true });
    const shared = { boardId, t, name: settings.agentName, language: settings.language };

    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 space-y-2">
                    <div className="flex items-start gap-3">
                        <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{opened?.[0].title ?? t.heading} <Hint id="calculations" /></h3>
                        <button onClick={async () => { if (await mayLeave()) onClose(); }} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                    </div>
                    {opened || view.edit ? <button onClick={async () => { if (await mayLeave()) show({}); }} className="text-xs text-indigo-300 hover:underline">← {t.back}</button>
                        : <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>}
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                    {view.edit ? <Edit {...shared} versions={opened} onDirty={setDirty} onDone={() => show({ entry: view.entry })} />
                        : opened ? (
                            <div className="space-y-3">
                                <p className="text-xs text-slate-500 leading-relaxed">{t.means}</p>
                                <Version key={opened[0].version} {...shared} v={opened[0]} uid={uid} when={when} />
                                <button onClick={() => show({ entry: view.entry, edit: true })} className={`${plain} text-xs`}>{t.edit}</button>
                                {opened.length > 1 && <details onToggle={e => setEarlier(e.currentTarget.open)}><summary className="cursor-pointer text-xs text-slate-400">{t.earlier}: {opened.length - 1}</summary>
                                    <div className="space-y-3 mt-2">{earlier && opened.slice(1).map(v => <Version key={v.version} {...shared} v={v} uid={uid} when={when} />)}</div></details>}
                            </div>
                        ) : (
                            <div className="space-y-3">
                                <button onClick={() => show({ edit: true })} className={`${main} text-xs`}>{t.create}</button>
                                {versions && !entries.length && <p className="text-slate-500">{t.empty}</p>}
                                <ul className="space-y-2">
                                    {entries.map(([v]) => {
                                        const checks = Object.values<CalcCheck>(v.checks);
                                        return (
                                            <li key={v.entry} className="border border-slate-800 rounded-xl p-3 text-xs space-y-1">
                                                <p className="text-sm text-slate-100 break-words">{v.title}</p>
                                                <p className="break-words">{shown(v.result)} · <Agreement t={t} stated={v.stated} value={v.result} /></p>
                                                <p className="text-slate-400 break-words">{t.version} {v.version} · {v.byName} · {checks.length ? `${t.repeated}: ${checks.map(c => `${sameResult(c.result, v.result) ? '✓' : '✕'} ${c.name}`).join(', ')}` : t.nobody}</p>
                                                <div className="flex gap-4 pt-1">
                                                    <button onClick={() => show({ entry: v.entry })} className="text-indigo-300 hover:underline">{t.open}</button>
                                                    {board.ownerId === uid && <button onClick={() => remove(v.entry)} className="text-rose-300 hover:underline">{t.remove}</button>}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </div>
                        )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default Calculations;
