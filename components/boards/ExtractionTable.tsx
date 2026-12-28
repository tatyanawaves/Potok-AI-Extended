import React, { useEffect, useRef, useState } from 'react';
import { PaperData } from '../../services/papersCore';
import { dateText } from '../../services/dateText';
import { changeColumns, saveCell, subscribeToExtraction, type Extraction } from '../../services/extraction';
import { extractionCsv, rowId, MAX_CELL, MAX_COLUMN_NAME, MAX_COLUMNS, MAX_WHERE, type Cell, type Column } from '../../services/extractionCore';
import { useConfirm } from '../Confirm';

/** What the team writes out of the papers a review included, and where in the paper each value stands. */

const TEXT = {
    en: {
        heading: 'Data from the papers', hint: 'One row per included paper. Next to each value, write where it stands in the paper: a page or a table. Everyone on the board fills it in and sees it at once.',
        start: 'Create the table', starting: ['Study design', 'Sample', 'Method', 'Result', 'Limitations'], notYet: 'The table is created by those who screened the papers, the review’s author or the board owner.',
        where: 'where', add: 'Add column', name: 'Column name', remove: 'Remove column', rename: 'Rename',
        sure: (c: string) => `Remove the column “${c}” for everyone? What is written in it will no longer be shown.`, paper: 'Paper', csv: 'Download table (CSV)',
        saving: 'Saving…', saved: 'Saved', lost: 'Not saved', last: (who: string, when: string) => `Last change: ${who}, ${when}`, filled: (n: number, all: number) => `Filled in: ${n} of ${all}`
    },
    ru: {
        heading: 'Данные из статей', hint: 'Одна строка на каждую включённую статью. Рядом со значением укажите, где оно в статье: страницу или таблицу. Заполняют все участники доски, изменения сразу видны всем.',
        start: 'Создать таблицу', starting: ['Дизайн исследования', 'Выборка', 'Метод', 'Результат', 'Ограничения'], notYet: 'Таблицу создают те, кто отбирал статьи, автор обзора или владелец доски.',
        where: 'где в статье', add: 'Добавить столбец', name: 'Название столбца', remove: 'Убрать столбец', rename: 'Переименовать',
        sure: (c: string) => `Убрать столбец «${c}» у всех? То, что в нём записано, больше не будет видно.`, paper: 'Статья', csv: 'Скачать таблицу (CSV)',
        saving: 'Сохраняю…', saved: 'Сохранено', lost: 'Не сохранено', last: (who: string, when: string) => `Последняя правка: ${who}, ${when}`, filled: (n: number, all: number) => `Заполнено: ${n} из ${all}`
    },
    kk: {
        heading: 'Мақалалардан алынған деректер', hint: 'Енгізілген әр мақалаға бір жол. Мәннің қасына оның мақаланың қай жерінде екенін жазыңыз: бетін немесе кестесін. Кестені тақтаның барлық мүшелері толтырады, өзгерістер бәріне бірден көрінеді.',
        start: 'Кесте жасау', starting: ['Зерттеу дизайны', 'Іріктеме', 'Әдіс', 'Нәтиже', 'Шектеулер'], notYet: 'Кестені мақалаларды іріктегендер, шолу авторы немесе тақта иесі жасайды.',
        where: 'мақаланың қай жерінде', add: 'Баған қосу', name: 'Баған атауы', remove: 'Бағанды алып тастау', rename: 'Атауын өзгерту',
        sure: (c: string) => `«${c}» бағанын барлығынан алып тастау керек пе? Онда жазылғандар бұдан былай көрінбейді.`, paper: 'Мақала', csv: 'Кестені жүктеп алу (CSV)',
        saving: 'Сақталуда…', saved: 'Сақталды', lost: 'Сақталмады', last: (who: string, when: string) => `Соңғы өзгеріс: ${who}, ${when}`, filled: (n: number, all: number) => `Толтырылғаны: ${n} / ${all}`
    }
};
type Words = typeof TEXT.ru;

const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200 placeholder:text-slate-500';
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

/** A value and its place. Kept as typed until it is saved; what others write shows once this one is. */
const CellFields: React.FC<{ cell: Cell | undefined, label: string, t: Words, onSave: (cell: Cell) => Promise<void> }> = ({ cell, label, t, onSave }) => {
    const [draft, setDraft] = useState<Cell | null>(null);
    const [state, setState] = useState<'' | 'saving' | 'saved' | 'lost'>('');
    const stored = cell ?? { text: '', where: '' };
    const shown = draft ?? stored;
    const now = useRef({ draft, stored, onSave });
    now.current = { draft, stored, onSave };

    const save = async () => {
        const { draft, stored, onSave } = now.current;
        if (!draft) return;
        if (draft.text === stored.text && draft.where === stored.where) { setDraft(null); setState(''); return; }
        setState('saving');
        try {
            await onSave(draft);
            // Typed on while it was being saved: that is still a draft.
            setDraft(latest => latest === draft ? null : latest);
            setState('saved');
        } catch { setState('lost'); }
    };
    useEffect(() => {
        const leave = () => { save(); };
        window.addEventListener('pagehide', leave);
        return () => { window.removeEventListener('pagehide', leave); leave(); };
    }, []);

    const change = (part: Partial<Cell>) => { setDraft({ ...shown, ...part }); setState(''); };
    return (
        <div className="space-y-1" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) save(); }}>
            <textarea value={shown.text} maxLength={MAX_CELL} rows={2} aria-label={label} onChange={e => change({ text: e.target.value })} className={field} />
            <input value={shown.where} maxLength={MAX_WHERE} placeholder={t.where} aria-label={`${label}: ${t.where}`} onChange={e => change({ where: e.target.value })} className={field} />
            {state && <p role={state === 'lost' ? 'alert' : 'status'} className={`text-xs ${state === 'lost' ? 'text-rose-300' : 'text-slate-500'}`}>{t[state]}</p>}
        </div>
    );
};

const ExtractionTable: React.FC<{
    boardId: string, setId: string, title: string, papers: PaperData[], included: number[], mayShape: boolean,
    name: string, language: string | undefined, onError: (error: unknown) => void, save: (name: string, type: string, text: string) => void
}> = ({ boardId, setId, title, papers, included, mayShape, name, language, onError, save }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const [data, setData] = useState<Extraction | null>(null);
    const [column, setColumn] = useState('');
    const [renaming, setRenaming] = useState<Column | null>(null);
    useEffect(() => subscribeToExtraction(boardId, setId, setData, onError), [boardId, setId]);

    if (!data) return null;
    const { columns, rows } = data;
    const change = (how: (now: Column[]) => Column[]) => changeColumns(boardId, setId, how).then(() => true, e => { onError(e); return false; });
    const cells = included.flatMap(i => (columns ?? []).map(c => rows[rowId(i)]?.cells?.[c.id]?.text));

    return (
        <section className="border border-slate-700 rounded-xl p-3 space-y-3">
            <h4 className="font-bold text-slate-100">{t.heading}</h4>
            <p className="text-xs text-slate-400 leading-relaxed">{t.hint}</p>
            {!columns ? (mayShape
                ? <button onClick={() => change(now => now.length ? now : t.starting.map(name => ({ id: newId(), name })))} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-500">{t.start}</button>
                : <p className="text-xs text-slate-400">{t.notYet}</p>
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-3">
                        <button onClick={() => save(`${title} - data.csv`, 'text/csv', `\ufeff${extractionCsv(columns, papers, included, rows)}`)} className={`${plain} text-xs`}>{t.csv}</button>
                        <span className="text-xs text-slate-400">{t.filled(cells.filter(text => text?.trim()).length, cells.length)}</span>
                    </div>
                    {mayShape && (
                        <ul className="flex flex-wrap gap-2 text-xs">
                            {columns.map(c => (
                                <li key={c.id} className="flex items-center gap-2 border border-slate-700 rounded-lg px-2 py-1 max-w-full">
                                    {renaming?.id === c.id
                                        ? <form onSubmit={async e => {
                                            e.preventDefault();
                                            const next = renaming.name.trim();
                                            if (!next || await change(now => now.map(x => x.id === c.id ? { ...x, name: next } : x))) setRenaming(null);
                                        }}><input autoFocus value={renaming.name} maxLength={MAX_COLUMN_NAME} aria-label={t.name} onChange={e => setRenaming({ ...renaming, name: e.target.value })}
                                            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} className={field} /></form>
                                        : <button onClick={() => setRenaming(c)} aria-label={`${t.rename}: ${c.name}`} title={t.rename} className="text-slate-300 hover:underline break-words min-w-0 text-left">{c.name}</button>}
                                    {columns.length > 1 && <button aria-label={`${t.remove}: ${c.name}`} className="text-slate-500 hover:text-rose-300"
                                        onClick={async () => { if (await confirm({ message: t.sure(c.name), confirmLabel: t.remove, danger: true })) change(now => now.filter(x => x.id !== c.id)); }}>✕</button>}
                                </li>
                            ))}
                            {columns.length < MAX_COLUMNS && (
                                <li><form className="flex gap-2" onSubmit={async e => {
                                    e.preventDefault();
                                    const next = column.trim();
                                    if (next && await change(now => now.length < MAX_COLUMNS ? [...now, { id: newId(), name: next }] : now)) setColumn('');
                                }}>
                                    <input value={column} maxLength={MAX_COLUMN_NAME} placeholder={t.name} aria-label={t.name} onChange={e => setColumn(e.target.value)} className={field} />
                                    <button disabled={!column.trim()} className={`${plain} !py-1 shrink-0`}>{t.add}</button>
                                </form></li>
                            )}
                        </ul>
                    )}
                    {/* One set of fields: rows of a table where there is room, a card per paper on a phone. */}
                    <div className="sm:overflow-x-auto">
                        <table className="block sm:table text-xs text-left border-collapse">
                            <thead className="hidden sm:table-header-group">
                                <tr>{[t.paper, ...columns.map(c => c.name)].map((h, i) => <th key={i} scope="col" className="p-2 border border-slate-800 text-slate-300 align-bottom break-words">{h}</th>)}</tr>
                            </thead>
                            <tbody className="block sm:table-row-group space-y-3">
                                {included.map(i => {
                                    const p = papers[i], row = rows[rowId(i)];
                                    return (
                                        <tr key={i} className="block sm:table-row border border-slate-800 rounded-xl p-3 space-y-2 align-top">
                                            <th scope="row" className="block sm:table-cell sm:p-2 sm:border sm:border-slate-800 sm:min-w-[11rem] font-normal align-top">
                                                <span className="block text-slate-100 font-bold break-words">{p.title}</span>
                                                <span className="block text-slate-400">{[p.authors[0], p.year].filter(Boolean).join(', ')}</span>
                                                {row?.byName && <span className="block text-slate-500 mt-1">{t.last(row.byName, dateText(row.at, language))}</span>}
                                            </th>
                                            {columns.map(c => (
                                                <td key={c.id} className="block sm:table-cell sm:p-2 sm:border sm:border-slate-800 sm:min-w-[13rem] align-top">
                                                    <span aria-hidden="true" className="block sm:hidden text-slate-400 mb-1 break-words">{c.name}</span>
                                                    <CellFields cell={row?.cells?.[c.id]} label={`${c.name}: ${p.title}`} t={t} onSave={cell => saveCell(boardId, setId, i, c.id, cell, name)} />
                                                </td>
                                            ))}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </section>
    );
};

export default ExtractionTable;
