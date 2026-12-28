import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AISettings, Board } from '../../types';
import { auth } from '../../services/firebase';
import { isBot } from '../../services/mentions';
import {
    Labeling, MAX_CATEGORIES, MAX_CATEGORY_CHARS, MAX_ITEMS, MAX_ITEM_CHARS, NONE, agreementOf, categoriesOf, isOpen, linesOf, problemWith, readTable, toCsv
} from '../../services/labelingCore';
import {
    createLabeling, deleteLabeling, finishLabeling, loadItems, saveLabels, settle, subscribeToLabelings, subscribeToLabels, subscribeToSettled
} from '../../services/labeling';
import { safeName } from '../../services/boardExportCore';
import { TableFileError, readTableFile } from '../../services/tableFile';
import { tableProblem } from './Calculations';
import { notifyAssigned, notifyToSettle } from '../../services/assigned';
import type { NoticePlace } from '../../services/mentionNotifications';
import { Hint } from '../Learning';
import { useConfirm } from '../Confirm';

/** Blind labelling of texts by two people, and how far they agree. */

const TEXT = {
    en: {
        heading: 'Blind labelling', close: 'Close', back: 'All sets', hint: 'Two people sort the same texts into categories. The server shows neither the other’s labels until both have finished.',
        create: 'New set', empty: 'No sets yet.', texts: (n: number) => `texts: ${n}`, by: 'made by', working: 'labelling', finished: 'finished', open: 'Results', label: 'Label', wait: 'Waiting for the other person', remove: 'Delete',
        sure: 'Delete this set with all its labels? This cannot be undone.', leave: 'Close without saving the new set?', leaveYes: 'Close',
        title: 'Name', instructions: 'Rules for labelling: what belongs where', categories: `Categories, one per line, from 2 to ${MAX_CATEGORIES}`, items: `Texts, one per line, up to ${MAX_ITEMS}`,
        file: 'Take from an Excel (.xlsx, first sheet), CSV or TXT file', column: 'Column with the text', header: 'The first row is a heading', who: 'Who labels', choose: 'choose', cancel: 'Cancel',
        ready: (n: number) => `Texts: ${n}.`, problem: { none: 'Add texts.', many: `There can be at most ${MAX_ITEMS} texts.`, long: `A text can have at most ${MAX_ITEM_CHARS} characters.`, big: 'Too much text for one set: split it.' },
        fixed: 'Texts, categories and people cannot be changed later.', two: 'The board needs at least two people.', make: 'Create',
        progress: (n: number, all: number) => `Labelled ${n} of ${all}`, keys: 'Number keys choose a category, arrows move between texts.', prev: 'Back', next: 'Next', nextEmpty: 'Next unlabelled',
        saving: 'Saving…', kept: 'Saved', finish: 'Finish', finishSure: 'Finish? Your labels can no longer be changed after that.',
        kappa: 'Cohen’s kappa', undefinedKappa: 'not defined: both used a single category', interval: '95% interval, approximate', same: 'Labelled alike', chance: 'expected by chance',
        kappaHint: '1 is full agreement, 0 is no better than chance. When one category is far more common than the others, kappa can be low even with high agreement, so report both numbers.',
        table: 'Who chose what', rows: 'rows', columns: 'columns', differ: (left: number, all: number) => `Disagreements: ${all}, not settled: ${left}`, allSame: 'There are no disagreements.',
        settleHint: 'Discuss and choose the final label. Kappa does not change: it is counted from the blind labels.', final: 'Final label', noFinal: 'not settled', csv: 'Download CSV', failed: 'It did not work'
    },
    ru: {
        heading: 'Слепая разметка', close: 'Закрыть', back: 'Все наборы', hint: 'Двое раскладывают одни и те же тексты по категориям. Сервер не показывает им метки друг друга, пока не закончат оба.',
        create: 'Новый набор', empty: 'Наборов пока нет.', texts: (n: number) => `текстов: ${n}`, by: 'создал(а)', working: 'размечает', finished: 'готово', open: 'Результат', label: 'Размечать', wait: 'Ждём второго участника', remove: 'Удалить',
        sure: 'Удалить этот набор со всеми метками? Вернуть его будет нельзя.', leave: 'Закрыть и не сохранять новый набор?', leaveYes: 'Закрыть',
        title: 'Название', instructions: 'Правила разметки: что к чему относить', categories: `Категории, по одной в строке, от 2 до ${MAX_CATEGORIES}`, items: `Тексты, по одному в строке, до ${MAX_ITEMS}`,
        file: 'Взять из файла Excel (.xlsx, первый лист), CSV или TXT', column: 'Столбец с текстом', header: 'Первая строка — заголовок', who: 'Кто размечает', choose: 'выберите', cancel: 'Отмена',
        ready: (n: number) => `Текстов: ${n}.`, problem: { none: 'Добавьте тексты.', many: `В наборе может быть не больше ${MAX_ITEMS} текстов.`, long: `В одном тексте может быть не больше ${MAX_ITEM_CHARS} знаков.`, big: 'Слишком много текста для одного набора: разделите его.' },
        fixed: 'Тексты, категории и участников потом изменить нельзя.', two: 'На доске должно быть хотя бы два человека.', make: 'Создать',
        progress: (n: number, all: number) => `Размечено ${n} из ${all}`, keys: 'Цифры выбирают категорию, стрелки листают тексты.', prev: 'Назад', next: 'Дальше', nextEmpty: 'К неразмеченному',
        saving: 'Сохраняю…', kept: 'Сохранено', finish: 'Закончить', finishSure: 'Закончить? После этого свои метки изменить нельзя.',
        kappa: 'Каппа Коэна', undefinedKappa: 'не определена: оба выбирали одну и ту же категорию', interval: '95% интервал, приблизительно', same: 'Совпало', chance: 'случайно совпало бы',
        kappaHint: '1 — полное согласие, 0 — не лучше случайного. Если одна категория встречается намного чаще других, каппа может быть низкой и при высоком совпадении, поэтому приводите оба числа.',
        table: 'Кто что выбрал', rows: 'строки', columns: 'столбцы', differ: (left: number, all: number) => `Расхождений: ${all}, не решено: ${left}`, allSame: 'Расхождений нет.',
        settleHint: 'Обсудите и выберите итоговую метку. Каппа не изменится: она считается по слепым меткам.', final: 'Итоговая метка', noFinal: 'не решено', csv: 'Скачать CSV', failed: 'Не получилось'
    },
    kk: {
        heading: 'Жасырын белгілеу', close: 'Жабу', back: 'Барлық жинақ', hint: 'Екі адам бірдей мәтіндерді санаттарға бөледі. Екеуі де аяқтамайынша, сервер оларға бір-бірінің белгілерін көрсетпейді.',
        create: 'Жаңа жинақ', empty: 'Әзірге жинақ жоқ.', texts: (n: number) => `мәтін: ${n}`, by: 'құрған', working: 'белгілеп жатыр', finished: 'дайын', open: 'Нәтиже', label: 'Белгілеу', wait: 'Екінші қатысушыны күтудеміз', remove: 'Жою',
        sure: 'Бұл жинақты барлық белгілерімен бірге жою керек пе? Қайтару мүмкін емес.', leave: 'Жаңа жинақты сақтамай жабу керек пе?', leaveYes: 'Жабу',
        title: 'Атауы', instructions: 'Белгілеу ережесі: ненің қайда жататыны', categories: `Санаттар, әр жолға біреуден, 2-ден ${MAX_CATEGORIES}-ға дейін`, items: `Мәтіндер, әр жолға біреуден, ең көбі ${MAX_ITEMS}`,
        file: 'Excel (.xlsx, бірінші парақ), CSV немесе TXT файлынан алу', column: 'Мәтін бағаны', header: 'Бірінші жол — тақырып', who: 'Кім белгілейді', choose: 'таңдаңыз', cancel: 'Бас тарту',
        ready: (n: number) => `Мәтін саны: ${n}.`, problem: { none: 'Мәтін қосыңыз.', many: `Жинақта ең көбі ${MAX_ITEMS} мәтін болады.`, long: `Бір мәтінде ең көбі ${MAX_ITEM_CHARS} таңба болады.`, big: 'Бір жинаққа мәтін тым көп: бөліңіз.' },
        fixed: 'Мәтіндерді, санаттарды және қатысушыларды кейін өзгертуге болмайды.', two: 'Тақтада кемінде екі адам болуы керек.', make: 'Құру',
        progress: (n: number, all: number) => `${all} мәтіннің ${n} белгіленді`, keys: 'Сандар санатты таңдайды, көрсеткілер мәтіндерді ауыстырады.', prev: 'Артқа', next: 'Әрі қарай', nextEmpty: 'Белгіленбегенге',
        saving: 'Сақтап жатырмын…', kept: 'Сақталды', finish: 'Аяқтау', finishSure: 'Аяқтау керек пе? Одан кейін белгілеріңізді өзгерте алмайсыз.',
        kappa: 'Коэн каппасы', undefinedKappa: 'анықталмаған: екеуі де бір ғана санатты таңдаған', interval: '95% аралық, шамамен', same: 'Сәйкес келді', chance: 'кездейсоқ сәйкестік',
        kappaHint: '1 — толық келісім, 0 — кездейсоқтан артық емес. Бір санат басқаларынан әлдеқайда жиі кездессе, сәйкестік жоғары болса да каппа төмен болуы мүмкін, сондықтан екі санды да келтіріңіз.',
        table: 'Кім нені таңдады', rows: 'жолдар', columns: 'бағандар', differ: (left: number, all: number) => `Айырмашылық: ${all}, шешілмегені: ${left}`, allSame: 'Айырмашылық жоқ.',
        settleHint: 'Талқылап, қорытынды белгіні таңдаңыз. Каппа өзгермейді: ол жасырын белгілер бойынша есептеледі.', final: 'Қорытынды белгі', noFinal: 'шешілмеген', csv: 'CSV жүктеу', failed: 'Орындалмады'
    }
};
type Words = typeof TEXT.ru;
export const labelingWords = (language: string | undefined): Words => TEXT[language as keyof typeof TEXT] ?? TEXT.ru;

const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
const main = 'px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200';

interface PartProps { boardId: string; t: Words; onError: (error: unknown) => void }

const NewSet: React.FC<PartProps & { board: Board, place: NoticePlace, onDirty: (dirty: boolean) => void, onDone: () => void }> = ({ boardId, board, place, t, onError, onDirty, onDone }) => {
    const people = board.members.filter(m => !isBot(m));
    const [title, setTitle] = useState('');
    const [instructions, setInstructions] = useState('');
    const [categories, setCategories] = useState('');
    const [typed, setTyped] = useState('');
    const [table, setTable] = useState<string[][] | null>(null);
    const [column, setColumn] = useState(0);
    const [header, setHeader] = useState(true);
    const [raters, setRaters] = useState<string[]>(people.length === 2 ? people.map(p => p.id) : [auth.currentUser?.uid ?? '', '']);
    const [busy, setBusy] = useState(false);

    useEffect(() => onDirty(Boolean(title || instructions || categories || typed || table)), [title, instructions, categories, typed, table]);

    const items = table ? table.slice(header ? 1 : 0).map(row => row[column] ?? '').filter(Boolean) : linesOf(typed);
    const names = categoriesOf(categories);
    const problem = problemWith(items);
    const ready = title.trim() && names.length >= 2 && names.length <= MAX_CATEGORIES && !problem && raters.every(Boolean) && raters[0] !== raters[1];

    const read = async (file: File | undefined) => {
        if (!file) return;
        try {
            const { text } = await readTableFile(file);
            if (/\.txt$/i.test(file.name)) { setTable(null); setTyped(linesOf(text).join('\n')); return; }
            const rows = readTable(text);
            // Most likely the text is where the cells are longest.
            const length = (c: number) => rows.slice(1, 50).reduce((sum, row) => sum + (row[c]?.length ?? 0), 0);
            setColumn((rows[0] ?? []).reduce((best, _, c) => length(c) > length(best) ? c : best, 0));
            setHeader(rows.length > 1);
            setTable(rows);
        } catch (e) { onError(e); }
    };
    const save = async () => {
        setBusy(true);
        try {
            const set = {
                title: title.trim(), instructions: instructions.trim(), categories: names, raters,
                raterNames: raters.map(id => (people.find(p => p.id === id)?.name || 'User').slice(0, 60))
            };
            await createLabeling(boardId, set, items, place.name);
            notifyAssigned(set, place);
            onDone();
        } catch (e) { onError(e); setBusy(false); }
    };

    if (people.length < 2) return <p className="text-slate-400">{t.two}</p>;
    return (
        <form onSubmit={e => { e.preventDefault(); save(); }} className="space-y-3 text-xs">
            <label className="block">{t.title}<input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} className={`${field} mt-1`} /></label>
            <label className="block">{t.instructions}<textarea value={instructions} onChange={e => setInstructions(e.target.value)} maxLength={4000} rows={3} className={`${field} mt-1`} /></label>
            <label className="block">{t.categories}<textarea value={categories} onChange={e => setCategories(e.target.value)} maxLength={(MAX_CATEGORY_CHARS + 1) * MAX_CATEGORIES} rows={3} className={`${field} mt-1`} /></label>
            {table ? (
                <div className="border border-slate-800 rounded-lg p-3 space-y-2">
                    <label className="block">{t.column}
                        <select value={column} onChange={e => setColumn(Number(e.target.value))} className={`${field} mt-1`}>
                            {(table[0] ?? []).map((cell, c) => <option key={c} value={c}>{c + 1}. {cell.slice(0, 60)}</option>)}
                        </select>
                    </label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={header} onChange={e => setHeader(e.target.checked)} />{t.header}</label>
                    <p className="text-slate-400 break-words line-clamp-3">1. {items[0]}</p>
                    <button type="button" onClick={() => setTable(null)} className="text-indigo-300 hover:underline">{t.cancel}</button>
                </div>
            ) : (
                <label className="block">{t.items}<textarea value={typed} onChange={e => setTyped(e.target.value)} rows={6} className={`${field} mt-1`} /></label>
            )}
            <label className="block">{t.file}<input type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,text/plain" onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} className="block mt-1 max-w-full" /></label>
            <fieldset className="grid sm:grid-cols-2 gap-2">
                <legend className="mb-1">{t.who}</legend>
                {[0, 1].map(i => (
                    <select key={i} value={raters[i]} aria-label={`${t.who} ${i + 1}`} onChange={e => setRaters(now => now.map((r, j) => j === i ? e.target.value : r))} className={field}>
                        <option value="">{t.choose}</option>
                        {people.map(p => <option key={p.id} value={p.id} disabled={raters[1 - i] === p.id}>{p.name}</option>)}
                    </select>
                ))}
            </fieldset>
            <p className={problem && problem !== 'none' ? 'text-rose-300' : 'text-slate-400'} role="status">{problem ? t.problem[problem] : t.ready(items.length)} {t.fixed}</p>
            <div className="flex gap-2">
                <button className={main} disabled={busy || !ready}>{t.make}</button>
                <button type="button" className={plain} disabled={busy} onClick={onDone}>{t.cancel}</button>
            </div>
        </form>
    );
};

/** `show` draws an item that is not plain text. */
export const Labels: React.FC<PartProps & { set: Labeling, uid: string, place: NoticePlace, show?: (item: any) => React.ReactNode }> = ({ boardId, set, uid, place, show, t, onError }) => {
    const confirm = useConfirm();
    const [items, setItems] = useState<string[] | null>(null);
    const [labels, setLabels] = useState<number[] | null>(null);
    const [at, setAt] = useState(0);
    const [state, setState] = useState<'' | 'saving' | 'kept' | 'finishing'>('');
    const latest = useRef<number[] | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const body = useRef<HTMLDivElement>(null);

    useEffect(() => { loadItems(boardId, set.id).then(setItems, onError); }, [boardId, set.id]);
    useEffect(() => {
        let first = true;
        return subscribeToLabels(boardId, set.id, uid, saved => {
            // What is not saved yet is newer than what the server has.
            if (timer.current !== undefined) return;
            const now = saved ?? Array<number>(set.count).fill(NONE);
            latest.current = now;
            setLabels(now);
            if (first) setAt(Math.max(0, now.indexOf(NONE)));
            first = false;
        }, onError);
    }, [boardId, set.id, uid]);

    const flush = useCallback(async () => {
        if (timer.current === undefined) return;
        clearTimeout(timer.current);
        timer.current = undefined;
        try { await saveLabels(boardId, set.id, latest.current!); if (timer.current === undefined) setState('kept'); }
        catch (e) { setState(''); onError(e); }
    }, [boardId, set.id]);
    useEffect(() => {
        const leave = () => { flush(); };
        window.addEventListener('pagehide', leave);
        return () => { window.removeEventListener('pagehide', leave); leave(); };
    }, [flush]);

    const go = (to: number) => { setAt(Math.min(set.count - 1, Math.max(0, to))); body.current?.scrollTo(0, 0); };
    const choose = (category: number) => {
        if (!latest.current || state === 'finishing') return;
        const now = latest.current.map((c, i) => i === at ? category : c);
        latest.current = now;
        setLabels(now);
        setState('saving');
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 1000);
        go(at + 1);
    };
    const finish = async () => {
        if (!(await confirm({ message: t.finishSure, confirmLabel: t.finish }))) return;
        clearTimeout(timer.current);
        timer.current = undefined;
        setState('finishing');
        try { await finishLabeling(boardId, set.id, latest.current!); notifyToSettle(boardId, set.id, place); }
        catch (e) { setState(''); onError(e); }
    };

    const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
    onKey.current = e => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).closest?.('input,textarea,select')) return;
        // Another dialog, such as the question before finishing, is on top.
        if (document.querySelectorAll('[aria-modal="true"]').length > 1) return;
        const category = /^[0-9]$/.test(e.key) ? (Number(e.key) + 9) % 10 : -1;
        if (category >= 0 && category < set.categories.length) choose(category);
        else if (e.key === 'ArrowLeft') go(at - 1);
        else if (e.key === 'ArrowRight') go(at + 1);
    };
    useEffect(() => {
        const listen = (e: KeyboardEvent) => onKey.current(e);
        window.addEventListener('keydown', listen);
        return () => window.removeEventListener('keydown', listen);
    }, []);

    if (!items || !labels) return null;
    const count = labels.filter(c => c !== NONE).length;
    const empty = labels.findIndex((c, i) => c === NONE && i > at);
    return (
        <div className="space-y-3">
            {set.instructions && <details open={count === 0} className="text-xs text-slate-400"><summary className="cursor-pointer">{t.instructions}</summary><p className="mt-1 whitespace-pre-wrap break-words">{set.instructions}</p></details>}
            <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-400">
                <span>{t.progress(count, set.count)}</span>
                <span role="status">{state === 'saving' || state === 'finishing' ? t.saving : state === 'kept' ? t.kept : ''}</span>
            </div>
            <div ref={body} className="border border-slate-700 rounded-xl p-3 min-h-24 max-h-[40dvh] overflow-y-auto">
                <p className="text-xs text-slate-500 mb-1">{at + 1} / {set.count}</p>
                {show ? show(items[at]) : <p className="text-slate-100 whitespace-pre-wrap break-words">{items[at]}</p>}
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t.label}>
                {set.categories.map((name, c) => (
                    <button key={c} onClick={() => choose(c)} aria-pressed={labels[at] === c} disabled={state === 'finishing'}
                        className={`px-3 py-2 rounded-lg border text-left break-words max-w-full ${labels[at] === c ? 'border-indigo-400 bg-indigo-600 text-white' : 'border-slate-600 text-slate-200 hover:bg-slate-800'}`}>
                        <span className="opacity-60 mr-1.5">{(c + 1) % 10}</span>{name}
                    </button>
                ))}
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
                <button onClick={() => go(at - 1)} disabled={at === 0} className={plain}>{t.prev}</button>
                <button onClick={() => go(at + 1)} disabled={at === set.count - 1} className={plain}>{t.next}</button>
                {count < set.count
                    ? <button onClick={() => go(empty >= 0 ? empty : labels.indexOf(NONE))} className={plain}>{t.nextEmpty}</button>
                    : <button onClick={finish} disabled={state === 'finishing'} className={main}>{t.finish}</button>}
            </div>
            <p className="text-xs text-slate-500 hidden sm:block">{t.keys}</p>
        </div>
    );
};

/** Both people's labels and what was settled, once the server lets them be read. */
export const useLabels = (boardId: string, set: Labeling | undefined, onError: (error: unknown) => void) => {
    const [labels, setLabels] = useState<(number[] | null)[]>([null, null]);
    const [settled, setSettled] = useState<Record<string, number> | null>(null);
    const open = set && isOpen(set) ? set.id : '';
    useEffect(() => {
        setLabels([null, null]); setSettled(null);
        if (!open) return;
        const stops = [
            ...set!.raters.map((who, i) => subscribeToLabels(boardId, open, who, l => setLabels(now => now.map((x, j) => j === i ? l : x)), onError)),
            subscribeToSettled(boardId, open, setSettled, onError)
        ];
        return () => stops.forEach(stop => stop());
    }, [boardId, open]);
    return labels[0] && labels[1] && settled ? { first: labels[0], second: labels[1], settled } : null;
};

const Results: React.FC<PartProps & { set: Labeling, uid: string }> = ({ boardId, set, uid, t, onError }) => {
    const [items, setItems] = useState<string[] | null>(null);
    const labels = useLabels(boardId, set, onError);
    useEffect(() => { loadItems(boardId, set.id).then(setItems, onError); }, [boardId, set.id]);

    if (!items || !labels) return null;
    const { first, second, settled } = labels;
    const a = agreementOf(first, second, set.categories.length);
    const differ = items.map((_, i) => i).filter(i => first[i] !== second[i]);
    const percent = (x: number) => `${Math.round(x * 100)}%`;
    const download = () => {
        // The mark lets Excel read it as UTF-8.
        const url = URL.createObjectURL(new Blob(['\ufeff', toCsv(set, items, first, second, settled)], { type: 'text/csv' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${safeName(set.title)}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return (
        <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
                <div className="border border-slate-700 rounded-xl p-3">
                    <p className="text-xs text-slate-400">{t.kappa}</p>
                    {a.kappa === null ? <p className="text-slate-200">{t.undefinedKappa}</p> : <p className="text-2xl font-bold text-white">{a.kappa.toFixed(2)}</p>}
                    {a.interval && <p className="text-xs text-slate-500">{t.interval}: {a.interval[0].toFixed(2)} … {a.interval[1].toFixed(2)}</p>}
                </div>
                <div className="border border-slate-700 rounded-xl p-3">
                    <p className="text-xs text-slate-400">{t.same}</p>
                    <p className="text-2xl font-bold text-white">{percent(a.observed)}</p>
                    <p className="text-xs text-slate-500">{a.same} / {a.n}; {t.chance}: {percent(a.expected)}</p>
                </div>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">{t.kappaHint}</p>
            <button onClick={download} className={`${plain} text-xs`}>{t.csv}</button>
            <div className="overflow-x-auto">
                <table className="text-xs border-collapse">
                    <caption className="text-left text-slate-400 mb-1">{t.table}: {t.rows} — {set.raterNames[0]}, {t.columns} — {set.raterNames[1]}</caption>
                    <thead><tr><td />{set.categories.map((c, i) => <th key={i} scope="col" className="p-2 border border-slate-800 font-normal text-slate-300">{c}</th>)}</tr></thead>
                    <tbody>{a.table.map((row, i) => (
                        <tr key={i}><th scope="row" className="p-2 border border-slate-800 font-normal text-slate-300 text-left">{set.categories[i]}</th>
                            {row.map((n, j) => <td key={j} className={`p-2 border border-slate-800 text-center ${i === j ? 'bg-emerald-950/40 text-emerald-200' : n ? 'text-amber-200' : 'text-slate-600'}`}>{n}</td>)}</tr>
                    ))}</tbody>
                </table>
            </div>
            <section className="space-y-2">
                <h4 className="text-xs font-bold text-slate-200">{differ.length ? t.differ(differ.filter(i => settled[i] === undefined).length, differ.length) : t.allSame}</h4>
                {differ.length > 0 && <p className="text-xs text-slate-400">{t.settleHint}</p>}
                <ul className="space-y-2">
                    {differ.map(i => (
                        <li key={i} className="border border-slate-800 rounded-xl p-3 space-y-1.5">
                            <p className="text-slate-100 whitespace-pre-wrap break-words"><span className="text-slate-500">{i + 1}.</span> {items[i]}</p>
                            <p className="text-xs text-slate-400 break-words">{set.raterNames[0]}: {set.categories[first[i]]} · {set.raterNames[1]}: {set.categories[second[i]]}</p>
                            <label className="flex flex-wrap items-center gap-2 text-xs">{t.final}
                                <select value={settled[i] ?? ''} disabled={!set.raters.includes(uid)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 max-w-full"
                                    onChange={e => settle(boardId, set.id, i, e.target.value === '' ? null : Number(e.target.value)).catch(onError)}>
                                    <option value="">{t.noFinal}</option>
                                    {set.categories.map((c, n) => <option key={n} value={n}>{c}</option>)}
                                </select>
                            </label>
                        </li>
                    ))}
                </ul>
            </section>
        </div>
    );
};

const BlindLabeling: React.FC<{ board: Board, settings: AISettings, channel: NoticePlace['channel'], onClose: () => void }> = ({ board, settings, channel, onClose }) => {
    const t = TEXT[settings.language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const boardId = board.id!;
    const uid = auth.currentUser?.uid ?? '';
    const [sets, setSets] = useState<Labeling[] | null>(null);
    const [view, setView] = useState<'list' | 'new' | { id: string }>('list');
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const say = useCallback((e: unknown) => setError(e instanceof TableFileError ? tableProblem(settings.language, e)
        : `${t.failed}: ${e instanceof Error ? e.message : e}`), [t]);

    useEffect(() => subscribeToLabelings(boardId, all => setSets(all.filter(s => !s.screen)), say), [boardId]);

    const show = (next: typeof view) => { setError(''); setDirty(false); setView(next); };
    const opened = typeof view === 'object' ? sets?.find(s => s.id === view.id) : undefined;
    const close = async () => {
        if (view === 'new' && dirty && !(await confirm({ message: t.leave, confirmLabel: t.leaveYes, danger: true }))) return;
        onClose();
    };
    const remove = async (set: Labeling) => {
        if (!(await confirm({ message: t.sure, confirmLabel: t.remove, danger: true }))) return;
        setError('');
        try { await deleteLabeling(boardId, set); } catch (e) { say(e); }
    };
    const toLabel = (s: Labeling) => s.raters.includes(uid) && !s.done.includes(uid);
    const part = { boardId, t, onError: say };
    const place: NoticePlace = { board: { id: boardId, name: board.name }, channel, name: settings.agentName };

    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 space-y-2">
                    <div className="flex items-start gap-3">
                        <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{opened?.title ?? t.heading} <Hint id="labeling" /></h3>
                        <button onClick={close} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                    </div>
                    {opened ? <button onClick={() => show('list')} className="text-xs text-indigo-300 hover:underline">← {t.back}</button>
                        : <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>}
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                    {view === 'new' ? <NewSet {...part} board={board} place={place} onDirty={setDirty} onDone={() => show('list')} />
                        : opened ? (isOpen(opened) ? <Results key={opened.id} {...part} set={opened} uid={uid} />
                            : toLabel(opened) ? <Labels key={opened.id} {...part} set={opened} uid={uid} place={place} />
                                : <p role="status">{t.wait}</p>)
                            : <div className="space-y-3">
                                <button onClick={() => show('new')} className={`${main} text-xs`}>{t.create}</button>
                                {sets && !sets.length && <p className="text-slate-500">{t.empty}</p>}
                                <ul className="space-y-2">
                                    {sets?.map(s => (
                                        <li key={s.id} className="border border-slate-800 rounded-xl p-3">
                                            <p className="text-slate-100 break-words">{s.title}</p>
                                            <p className="text-xs text-slate-400 break-words">{t.texts(s.count)} · {s.raters.map((r, i) => `${s.raterNames[i]}: ${s.done.includes(r) ? t.finished : t.working}`).join(' · ')}</p>
                                            <p className="text-xs text-slate-500 break-words">{t.by} {s.createdByName}, {new Date(s.createdAt).toLocaleDateString(settings.language || 'ru')}</p>
                                            <div className="flex flex-wrap gap-4 mt-2 text-xs">
                                                {(isOpen(s) || toLabel(s)) && <button onClick={() => show({ id: s.id })} className="text-indigo-300 hover:underline">{isOpen(s) ? t.open : t.label}</button>}
                                                {(s.createdBy === uid || board.ownerId === uid) && <button onClick={() => remove(s)} className="text-rose-300 hover:underline">{t.remove}</button>}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </div>}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default BlindLabeling;
