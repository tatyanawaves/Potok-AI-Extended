import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AISettings, Board } from '../../types';
import { auth } from '../../services/firebase';
import { isBot } from '../../services/mentions';
import { safeName } from '../../services/boardExportCore';
import { decodeText, isOpen, categoriesOf, MAX_CATEGORY_CHARS, NONE } from '../../services/labelingCore';
import { beginFullText, createLabeling, deleteLabeling, loadItems, setStudies, settle, subscribeToLabelings } from '../../services/labeling';
import { PaperData, parseLibrary, skippedIn, toBibtex } from '../../services/papersCore';
import {
    INCLUDE, MAX_REASONS, MAX_RECORDS, MAX_RECORDS_BYTES, MAX_SOURCES, FlowWords, ScreenSet, flowOf, isScreen, mergeRecords, prismaSvg, resultOf, screenCsv
} from '../../services/screeningCore';
import { notifyAssigned } from '../../services/assigned';
import type { NoticePlace } from '../../services/mentionNotifications';
import { useConfirm } from '../Confirm';
import ExtractionTable from './ExtractionTable';
import { Labels, labelingWords, useLabels } from './BlindLabeling';

/** Screening papers for a review: two people decide blind, a third settles, PRISMA counts. */

const TEXT = {
    en: {
        hint: 'Two people decide on every paper without seeing each other’s decisions, first by title and abstract, then by full text. A third person settles disagreements. The PRISMA 2020 diagram fills in by itself.',
        create: 'New review', empty: 'No reviews yet.', back: 'All reviews', records: 'records', open: 'Open', remove: 'Delete', sure: 'Delete this review with all its decisions? This cannot be undone.',
        title: 'Review question', criteria: 'Inclusion and exclusion criteria', sources: 'Where the records come from', library: 'Library of this board', file: 'Add export files', nameSource: 'Name of the source',
        files: 'BibTeX, RIS, CSL JSON, PubMed (.nbib) and CSV files fit. Name each source as in your search: PubMed, Scopus and so on.', nothing: (f: string) => `No papers found in “${f}”.`, big: (f: string) => `“${f}” is larger than 20 MB.`,
        total: (n: number, d: number) => `To screen: ${n}. Duplicates removed: ${d}.`, many: `One review holds at most ${MAX_RECORDS} records.`, noAbstract: (n: number) => ` Without an abstract: ${n}.`, skipped: (n: number) => `without a title, left out: ${n}`,
        reasons: `Reasons to exclude a full text, one per line, up to ${MAX_REASONS}`, reasonsDefault: 'Different topic\nDifferent type of study\nNo data needed for the review',
        who: 'Who decides', choose: 'choose', judge: 'Who settles disagreements', nobody: 'the two together', fixed: 'Records, reasons and people cannot be changed later.', make: 'Create', cancel: 'Cancel', two: 'The board needs at least two people.',
        include: 'Include', exclude: 'Exclude', noText: 'No full text found', stage: { 1: 'Stage 1: title and abstract', 2: 'Stage 2: full text' }, unsure: 'When in doubt at this stage, include: the full text will settle it.',
        screen: 'Decide', working: 'deciding', finished: 'finished', agreement: (k: string, p: string) => `Include or not: kappa ${k}, agreement ${p}`, noKappa: 'not defined',
        differ: (n: number) => `To settle: ${n}`, settled: 'All decisions are settled.', settles: (who: string) => `Settled by: ${who}`, undecided: 'not settled', change: 'Settled disagreements',
        begin: (n: number) => `Begin full texts: ${n}`, beginSure: 'Begin the second stage? Decisions of the first one can no longer be changed.', waitCreator: 'The review’s author or the board owner begins the second stage.',
        diagram: 'PRISMA diagram', download: 'Download diagram (SVG)', csv: 'CSV', bib: 'Included papers (.bib)', reports: 'The diagram counts papers. If several describe one study, give the number of studies here.', studies: 'Studies in the included papers', failed: 'It did not work',
        prisma: { identified: 'Records identified', removed: 'Removed before screening', duplicates: 'duplicates', screened: 'Records screened', excluded: 'Records excluded', sought: 'Reports sought for retrieval', noText: 'Reports not retrieved', assessed: 'Reports assessed for eligibility', excludedText: 'Reports excluded', included: 'Reports included in review', studies: 'Studies included in review' }
    },
    ru: {
        hint: 'Двое решают по каждой статье, не видя решений друг друга: сначала по названию и аннотации, потом по полному тексту. Разногласия решает третий. Схема PRISMA 2020 заполняется сама.',
        create: 'Новый обзор', empty: 'Обзоров пока нет.', back: 'Все обзоры', records: 'записей', open: 'Открыть', remove: 'Удалить', sure: 'Удалить этот обзор со всеми решениями? Вернуть его будет нельзя.',
        title: 'Вопрос обзора', criteria: 'Критерии включения и исключения', sources: 'Откуда записи', library: 'Библиотека этой доски', file: 'Добавить файлы выгрузки', nameSource: 'Название источника',
        files: 'Подходят BibTeX, RIS, CSL JSON, PubMed (.nbib) и CSV. Назовите источники так, как искали: PubMed, Scopus и так далее.', nothing: (f: string) => `В файле «${f}» не нашлось статей.`, big: (f: string) => `Файл «${f}» больше 20 МБ.`,
        total: (n: number, d: number) => `К отбору: ${n}. Убрано дублей: ${d}.`, many: `В одном обзоре может быть не больше ${MAX_RECORDS} записей.`, noAbstract: (n: number) => ` Без аннотации: ${n}.`, skipped: (n: number) => `без названия, пропущено: ${n}`,
        reasons: `Причины исключить полный текст, по одной в строке, до ${MAX_REASONS}`, reasonsDefault: 'Другая тема\nДругой тип исследования\nНет нужных данных',
        who: 'Кто отбирает', choose: 'выберите', judge: 'Кто решает разногласия', nobody: 'эти двое вместе', fixed: 'Записи, причины и участников потом изменить нельзя.', make: 'Создать', cancel: 'Отмена', two: 'На доске должно быть хотя бы два человека.',
        include: 'Включить', exclude: 'Исключить', noText: 'Полный текст не найден', stage: { 1: 'Этап 1: название и аннотация', 2: 'Этап 2: полный текст' }, unsure: 'Сомневаетесь на этом этапе — включайте: решит полный текст.',
        screen: 'Отбирать', working: 'отбирает', finished: 'готово', agreement: (k: string, p: string) => `Включить или нет: каппа ${k}, совпадение ${p}`, noKappa: 'не определена',
        differ: (n: number) => `Осталось решить: ${n}`, settled: 'Все решения приняты.', settles: (who: string) => `Решает: ${who}`, undecided: 'не решено', change: 'Решённые разногласия',
        begin: (n: number) => `Перейти к полным текстам: ${n}`, beginSure: 'Начать второй этап? Решения первого изменить будет нельзя.', waitCreator: 'Второй этап начинает автор обзора или владелец доски.',
        diagram: 'Схема PRISMA', download: 'Скачать схему (SVG)', csv: 'CSV', bib: 'Включённые статьи (.bib)', reports: 'Схема считает статьи. Если несколько статей описывают одно исследование, укажите здесь число исследований.', studies: 'Исследований во включённых статьях', failed: 'Не получилось',
        prisma: { identified: 'Найдено записей', removed: 'Убрано до отбора', duplicates: 'дубли', screened: 'Просмотрено записей', excluded: 'Исключено записей', sought: 'Запрошено полных текстов', noText: 'Полный текст не найден', assessed: 'Оценено полных текстов', excludedText: 'Исключено полных текстов', included: 'Включено статей', studies: 'Включено исследований' }
    },
    kk: {
        hint: 'Екі адам әр мақала бойынша бір-бірінің шешімін көрмей шешеді: алдымен атауы мен аңдатпасы, сосын толық мәтіні бойынша. Келіспеушілікті үшінші адам шешеді. PRISMA 2020 сызбасы өзі толады.',
        create: 'Жаңа шолу', empty: 'Әзірге шолу жоқ.', back: 'Барлық шолу', records: 'жазба', open: 'Ашу', remove: 'Жою', sure: 'Бұл шолуды барлық шешімімен бірге жою керек пе? Қайтару мүмкін емес.',
        title: 'Шолу сұрағы', criteria: 'Қосу және шығару өлшемдері', sources: 'Жазбалар қайдан', library: 'Осы тақтаның кітапханасы', file: 'Экспорт файлдарын қосу', nameSource: 'Дереккөз атауы',
        files: 'BibTeX, RIS, CSL JSON, PubMed (.nbib) және CSV файлдары жарайды. Дереккөздерді іздегеніңіздей атаңыз: PubMed, Scopus және т.б.', nothing: (f: string) => `«${f}» файлында мақала табылмады.`, big: (f: string) => `«${f}» файлы 20 МБ-тан үлкен.`,
        total: (n: number, d: number) => `Іріктеуге: ${n}. Алынған қайталама: ${d}.`, many: `Бір шолуда ең көбі ${MAX_RECORDS} жазба болады.`, noAbstract: (n: number) => ` Аңдатпасыз: ${n}.`, skipped: (n: number) => `атауы жоқ, өткізілді: ${n}`,
        reasons: `Толық мәтінді шығару себептері, әр жолға біреуден, ең көбі ${MAX_REASONS}`, reasonsDefault: 'Басқа тақырып\nЗерттеу түрі басқа\nКеректі дерек жоқ',
        who: 'Кім іріктейді', choose: 'таңдаңыз', judge: 'Келіспеушілікті кім шешеді', nobody: 'осы екеуі бірге', fixed: 'Жазбаларды, себептерді және қатысушыларды кейін өзгертуге болмайды.', make: 'Құру', cancel: 'Бас тарту', two: 'Тақтада кемінде екі адам болуы керек.',
        include: 'Қосу', exclude: 'Шығару', noText: 'Толық мәтін табылмады', stage: { 1: '1-кезең: атауы мен аңдатпасы', 2: '2-кезең: толық мәтін' }, unsure: 'Бұл кезеңде күмәндансаңыз, қосыңыз: толық мәтін шешеді.',
        screen: 'Іріктеу', working: 'іріктеп жатыр', finished: 'дайын', agreement: (k: string, p: string) => `Қосу не қоспау: каппа ${k}, сәйкестік ${p}`, noKappa: 'анықталмаған',
        differ: (n: number) => `Шешу қалды: ${n}`, settled: 'Барлық шешім қабылданды.', settles: (who: string) => `Шешетін: ${who}`, undecided: 'шешілмеген', change: 'Шешілген келіспеушіліктер',
        begin: (n: number) => `Толық мәтіндерге өту: ${n}`, beginSure: 'Екінші кезеңді бастау керек пе? Бірінші кезең шешімдерін өзгерту мүмкін болмайды.', waitCreator: 'Екінші кезеңді шолу авторы немесе тақта иесі бастайды.',
        diagram: 'PRISMA сызбасы', download: 'Сызбаны жүктеу (SVG)', csv: 'CSV', bib: 'Қосылған мақалалар (.bib)', reports: 'Сызба мақалаларды санайды. Бірнеше мақала бір зерттеуді сипаттаса, зерттеу санын осында көрсетіңіз.', studies: 'Қосылған мақалалардағы зерттеу саны', failed: 'Орындалмады',
        prisma: { identified: 'Табылған жазба', removed: 'Іріктеуге дейін алынды', duplicates: 'қайталама', screened: 'Қаралған жазба', excluded: 'Шығарылған жазба', sought: 'Сұралған толық мәтін', noText: 'Толық мәтін табылмады', assessed: 'Бағаланған толық мәтін', excludedText: 'Шығарылған толық мәтін', included: 'Қосылған мақала', studies: 'Қосылған зерттеу' }
    }
};
type Words = Omit<typeof TEXT.ru, 'prisma'> & { prisma: FlowWords };

const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
const main = 'px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200';

const save = (name: string, type: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

const PaperCard: React.FC<{ paper: PaperData }> = ({ paper: p }) => {
    const link = p.doi ? `https://doi.org/${encodeURI(p.doi)}` : /^https?:\/\//.test(p.url ?? '') ? p.url : undefined;
    return (
        <div className="space-y-1">
            {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-slate-100 font-bold hover:underline break-words">{p.title}</a>
                : <p className="text-slate-100 font-bold break-words">{p.title}</p>}
            <p className="text-xs text-slate-400 break-words">{[p.authors.slice(0, 5).join('; '), p.venue, p.year].filter(Boolean).join(' · ')}</p>
            {p.abstract && <p className="text-slate-300 leading-relaxed break-words">{p.abstract}</p>}
        </div>
    );
};

interface Place { board: Board; settings: AISettings; channel: NoticePlace['channel']; papers: PaperData[]; onDirty: (dirty: boolean) => void }
interface Shared { t: Words; onError: (error: unknown) => void }

const NewReview: React.FC<Place & Shared & { onDone: () => void }> = ({ board, settings, channel, papers, t, onError, onDirty, onDone }) => {
    const people = board.members.filter(m => !isBot(m));
    const [title, setTitle] = useState('');
    const [criteria, setCriteria] = useState('');
    const [reasonText, setReasonText] = useState(t.reasonsDefault);
    const [useLibrary, setUseLibrary] = useState(false);
    const [files, setFiles] = useState<{ name: string, papers: PaperData[], skipped: number }[]>([]);
    const [raters, setRaters] = useState<string[]>([auth.currentUser?.uid ?? '', people.length === 2 ? people.find(p => p.id !== auth.currentUser?.uid)?.id ?? '' : '']);
    const [judge, setJudge] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => onDirty(Boolean(title || criteria || files.length)), [title, criteria, files.length]);
    useEffect(() => () => onDirty(false), []);

    const sources = [...(useLibrary && papers.length ? [{ name: t.library, papers }] : []), ...files];
    const { records, duplicates } = useMemo(() => mergeRecords(sources.map(s => s.papers.map(({ title, authors, year, venue, doi, url, abstract }) =>
        Object.fromEntries(Object.entries({ title, authors, year, venue, doi, url, abstract }).filter(([, v]) => v !== undefined)) as unknown as PaperData))),
    [useLibrary, papers, files]);
    const tooBig = useMemo(() => new TextEncoder().encode(JSON.stringify(records)).length > MAX_RECORDS_BYTES, [records]);
    const tooMany = records.length > MAX_RECORDS;
    const reasons = categoriesOf(reasonText);
    const nameOf = (id: string) => (people.find(p => p.id === id)?.name || 'User').slice(0, 60);
    const ready = title.trim() && records.length > 0 && !tooMany && !tooBig && reasons.length > 0 && reasons.length <= MAX_REASONS
        && raters.every(Boolean) && raters[0] !== raters[1] && !raters.includes(judge) && sources.every(s => s.name.trim());

    const read = async (chosen: File[]) => {
        for (const file of chosen.slice(0, MAX_SOURCES - 1 - files.length)) {
            try {
                if (file.size > 20 * 1024 * 1024) { onError(t.big(file.name)); continue; }
                const text = decodeText(await file.arrayBuffer());
                const found = parseLibrary(text);
                if (found.length) setFiles(now => [...now, { name: file.name.replace(/\.[^.]+$/, '').slice(0, 60), papers: found, skipped: skippedIn(text, found) }]);
                else onError(t.nothing(file.name));
            } catch (e) { onError(e); }
        }
    };
    const make = async () => {
        setBusy(true);
        try {
            const set = {
                title: title.trim(), instructions: criteria.trim(), categories: [t.include, t.exclude], raters, raterNames: raters.map(nameOf),
                screen: { stage: 1 as const, judge, judgeName: judge && nameOf(judge), duplicates, reasons, sources: sources.map(s => ({ name: s.name.trim(), count: s.papers.length })) }
            };
            await createLabeling(board.id!, set, records, settings.agentName);
            notifyAssigned(set, { board: { id: board.id!, name: board.name }, channel, name: settings.agentName });
            onDone();
        } catch (e) { onError(e); setBusy(false); }
    };

    if (people.length < 2) return <p className="text-slate-400">{t.two}</p>;
    return (
        <form onSubmit={e => { e.preventDefault(); make(); }} className="space-y-3 text-xs">
            <label className="block">{t.title}<input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} className={`${field} mt-1`} /></label>
            <label className="block">{t.criteria}<textarea value={criteria} onChange={e => setCriteria(e.target.value)} maxLength={4000} rows={3} className={`${field} mt-1`} /></label>
            <fieldset className="border border-slate-800 rounded-lg p-3 space-y-2">
                <legend className="px-1">{t.sources}</legend>
                <label className="flex items-center gap-2"><input type="checkbox" checked={useLibrary} disabled={!papers.length} onChange={e => setUseLibrary(e.target.checked)} />{t.library}: {papers.length}</label>
                {files.map((f, i) => (
                    <div key={i} className="flex items-center gap-2">
                        <input value={f.name} maxLength={60} aria-label={t.nameSource} onChange={e => { const name = e.target.value; setFiles(now => now.map((x, j) => j === i ? { ...x, name } : x)); }} className={`${field} flex-1 min-w-0`} />
                        <span>{f.papers.length}{f.skipped ? ` (${t.skipped(f.skipped)})` : ''}</span>
                        <button type="button" onClick={() => setFiles(now => now.filter((_, j) => j !== i))} aria-label={`${t.remove}: ${f.name}`} className="text-slate-500 hover:text-rose-300">✕</button>
                    </div>
                ))}
                <label className="block">{t.file}<input type="file" multiple accept=".bib,.bibtex,.ris,.nbib,.json,.csv,.tsv,.txt" className="block mt-1 max-w-full" onChange={e => { read([...(e.target.files ?? [])]); e.target.value = ''; }} /></label>
                <p className="text-slate-500 leading-relaxed">{t.files}</p>
                {sources.length > 0 && <p role="status" className={tooMany || tooBig ? 'text-rose-300' : 'text-emerald-300'}>{t.total(records.length, duplicates)}{t.noAbstract(records.filter(r => !r.abstract).length)}{tooMany ? ` ${t.many}` : tooBig ? ` ${labelingWords(settings.language).problem.big}` : ''}</p>}
            </fieldset>
            <label className="block">{t.reasons}<textarea value={reasonText} onChange={e => setReasonText(e.target.value)} maxLength={(MAX_CATEGORY_CHARS + 1) * MAX_REASONS} rows={3} className={`${field} mt-1`} /></label>
            <fieldset className="grid sm:grid-cols-2 gap-2">
                <legend className="mb-1">{t.who}</legend>
                {[0, 1].map(i => (
                    <select key={i} value={raters[i]} aria-label={`${t.who} ${i + 1}`} onChange={e => setRaters(now => now.map((r, j) => j === i ? e.target.value : r))} className={field}>
                        <option value="">{t.choose}</option>
                        {people.map(p => <option key={p.id} value={p.id} disabled={raters[1 - i] === p.id || judge === p.id}>{p.name}</option>)}
                    </select>
                ))}
            </fieldset>
            <label className="block">{t.judge}
                <select value={judge} onChange={e => setJudge(e.target.value)} className={`${field} mt-1`}>
                    <option value="">{t.nobody}</option>
                    {people.map(p => <option key={p.id} value={p.id} disabled={raters.includes(p.id)}>{p.name}</option>)}
                </select>
            </label>
            <p className="text-slate-400">{t.fixed}</p>
            <div className="flex gap-2">
                <button className={main} disabled={busy || !ready}>{t.make}</button>
                <button type="button" className={plain} disabled={busy} onClick={onDone}>{t.cancel}</button>
            </div>
        </form>
    );
};

type StageLabels = ReturnType<typeof useLabels>;

const Stage: React.FC<Shared & { boardId: string, set: ScreenSet, labels: StageLabels, papers: PaperData[] | null, uid: string, onScreen: () => void, children?: React.ReactNode }> = ({ boardId, set, labels, papers, uid, t, onError, onScreen, children }) => {
    const result = labels && resultOf(labels.first, labels.second, labels.settled);
    const { judge, judgeName, stage } = set.screen;
    const maySettle = !set.next && (judge ? judge === uid : set.raters.includes(uid));
    const differ = labels && papers ? papers.map((_, i) => i).filter(i => labels.first[i] !== labels.second[i]) : [];
    const row = (i: number) => (
        <li key={i} className="border border-slate-800 rounded-xl p-3 space-y-2">
            <PaperCard paper={papers![i]} />
            <p className="text-xs text-slate-400 break-words">{set.raterNames[0]}: {set.categories[labels!.first[i]]} · {set.raterNames[1]}: {set.categories[labels!.second[i]]}</p>
            <select value={labels!.settled[i] ?? ''} disabled={!maySettle} aria-label={`${t.settles(judgeName || t.nobody)}: ${papers![i].title}`} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs max-w-full"
                onChange={e => settle(boardId, set.id, i, e.target.value === '' ? null : Number(e.target.value)).catch(onError)}>
                <option value="">{t.undecided}</option>
                {set.categories.map((c, n) => <option key={n} value={n}>{c}</option>)}
            </select>
        </li>
    );
    const [open, done] = [differ.filter(i => result!.finals[i] === NONE), differ.filter(i => result!.finals[i] !== NONE)];
    return (
        <section className="border border-slate-700 rounded-xl p-3 space-y-2">
            <h4 className="font-bold text-slate-100">{t.stage[stage]}</h4>
            <p className="text-xs text-slate-400 break-words">{set.count} · {set.raters.map((r, i) => `${set.raterNames[i]}: ${set.done.includes(r) ? t.finished : t.working}`).join(' · ')}</p>
            {set.raters.includes(uid) && !set.done.includes(uid) && <button onClick={onScreen} className={`${main} text-xs`}>{t.screen}</button>}
            {result && labels && papers && (
                <>
                    <p className="text-xs">{t.agreement(result.agreement.kappa === null ? t.noKappa : result.agreement.kappa.toFixed(2), `${Math.round(result.agreement.observed * 100)}%`)}</p>
                    <p className={`text-xs ${result.unsettled ? 'text-amber-300' : 'text-emerald-300'}`}>{result.unsettled ? `${t.differ(result.unsettled)}. ${t.settles(judgeName || t.nobody)}` : t.settled}</p>
                    {open.length > 0 && <ul className="space-y-2">{open.map(row)}</ul>}
                    {done.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-slate-400">{t.change}: {done.length}</summary><ul className="space-y-2 mt-2">{done.map(row)}</ul></details>}
                    <button onClick={() => save(`${safeName(set.title)} - ${stage}.csv`, 'text/csv', `\ufeff${screenCsv(set, papers, labels.first, labels.second, labels.settled)}`)} className={`${plain} text-xs`}>{t.csv}</button>
                </>
            )}
            {children}
        </section>
    );
};

/** Papers of a stage; they never change. */
const usePapers = (boardId: string, id: string | undefined, onError: (e: unknown) => void) => {
    const [papers, setPapers] = useState<PaperData[] | null>(null);
    useEffect(() => {
        let gone = false;
        setPapers(null);
        if (id) loadItems<PaperData>(boardId, id).then(p => { if (!gone) setPapers(p); }, onError);
        return () => { gone = true; };
    }, [boardId, id]);
    return papers;
};

const Review: React.FC<Shared & { board: Board, settings: AISettings, channel: NoticePlace['channel'], one: ScreenSet, two?: ScreenSet, uid: string }> = ({ board, settings, channel, one, two, uid, t, onError }) => {
    const confirm = useConfirm();
    const boardId = board.id!;
    const place: NoticePlace = { board: { id: boardId, name: board.name }, channel, name: settings.agentName };
    const [screening, setScreening] = useState('');
    const [busy, setBusy] = useState(false);
    const labels1 = useLabels(boardId, one, onError), labels2 = useLabels(boardId, two, onError);
    const papers1 = usePapers(boardId, one.id, onError), papers2 = usePapers(boardId, two?.id, onError);
    const result1 = labels1 && resultOf(labels1.first, labels1.second, labels1.settled);
    const result2 = labels2 && resultOf(labels2.first, labels2.second, labels2.settled);
    const flow = { ...flowOf(one, result1, result2), ...(two?.studies === undefined ? {} : { studies: two.studies }) };
    const svg = prismaSvg(flow, t.prisma);

    const current = [one, two].find(s => s && s.id === screening && s.raters.includes(uid) && !s.done.includes(uid));
    if (current) return (
        <div className="space-y-2">
            <p className="text-xs text-slate-400">{t.stage[current.screen.stage]}{current.screen.stage === 1 ? `. ${t.unsure}` : ''}</p>
            <Labels boardId={boardId} set={current} uid={uid} place={place} t={labelingWords(settings.language)} onError={onError} show={(p: PaperData) => <PaperCard paper={p} />} />
        </div>
    );

    const left = result1 && papers1 && !result1.unsettled ? papers1.filter((_, i) => result1.finals[i] === INCLUDE) : null;
    const included = result2 && papers2 && !result2.unsettled ? papers2.filter((_, i) => result2.finals[i] === INCLUDE) : null;
    const begin = async () => {
        if (!(await confirm({ message: t.beginSure, confirmLabel: t.begin(left!.length) }))) return;
        setBusy(true);
        try { await beginFullText(boardId, one, [t.include, t.noText, ...one.screen.reasons], left!, settings.agentName); notifyAssigned(one, place); }
        catch (e) { onError(e); }
        finally { setBusy(false); }
    };
    const mayBegin = one.createdBy === uid || board.ownerId === uid;
    return (
        <div className="space-y-4">
            {one.instructions && <details className="text-xs text-slate-400"><summary className="cursor-pointer">{t.criteria}</summary><p className="mt-1 whitespace-pre-wrap break-words">{one.instructions}</p></details>}
            <Stage boardId={boardId} set={one} labels={labels1} papers={papers1} uid={uid} t={t} onError={onError} onScreen={() => setScreening(one.id)}>
                {!one.next && left && left.length > 0 && (mayBegin
                    ? <button onClick={begin} disabled={busy} className={`${main} text-xs ml-2`}>{t.begin(left.length)}</button>
                    : <p className="text-xs text-slate-400">{t.waitCreator}</p>)}
            </Stage>
            {two && <Stage boardId={boardId} set={two} labels={labels2} papers={papers2} uid={uid} t={t} onError={onError} onScreen={() => setScreening(two.id)}>
                {included && included.length > 0 && <button onClick={() => save(`${safeName(one.title)}.bib`, 'application/x-bibtex;charset=utf-8', toBibtex(included))} className={`${plain} text-xs ml-2`}>{t.bib}</button>}
            </Stage>}
            {two && result2 && papers2 && included && included.length > 0 && <ExtractionTable
                boardId={boardId} setId={two.id} title={safeName(one.title)} papers={papers2}
                included={result2.finals.flatMap((c, i) => c === INCLUDE ? [i] : [])}
                mayShape={board.ownerId === uid || two.createdBy === uid || two.raters.includes(uid)}
                name={settings.agentName} language={settings.language} onError={onError} save={save}
            />}
            <section className="space-y-2">
                <h4 className="font-bold text-slate-100">{t.diagram}</h4>
                <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} className="w-full rounded-lg"
                    alt={[`${t.prisma.identified}: ${flow.sources.reduce((n, s) => n + s.count, 0)}`, `${t.prisma.duplicates}: ${flow.duplicates}`,
                        ...(['screened', 'excluded', 'sought', 'noText', 'assessed', 'included'] as const).map(k => `${t.prisma[k]}: ${flow[k] ?? '…'}`)].join('; ')} />
                <p className="text-xs text-slate-500">{t.reports}</p>
                {two && included && included.length > 0 && (mayBegin || two.raters.includes(uid)) && (
                    <label className="block text-xs">{t.studies} <input type="number" min={1} max={included.length} defaultValue={two.studies ?? ''} className={`${field} !w-24 ml-2`}
                        onBlur={e => {
                            const n = e.target.value === '' ? null : Math.min(included.length, Math.max(1, Math.round(Number(e.target.value))));
                            e.target.value = n === null ? '' : String(n);
                            if ((n ?? undefined) !== two.studies) setStudies(boardId, two.id, n).catch(onError);
                        }} /></label>
                )}
                <button onClick={() => save(`${safeName(one.title)} - PRISMA.svg`, 'image/svg+xml', svg)} className={`${plain} text-xs`}>{t.download}</button>
            </section>
        </div>
    );
};

const PaperReview: React.FC<Place> = ({ board, settings, channel, papers, onDirty }) => {
    const t: Words = TEXT[settings.language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const boardId = board.id!;
    const uid = auth.currentUser?.uid ?? '';
    const [sets, setSets] = useState<ScreenSet[] | null>(null);
    const [view, setView] = useState<'list' | 'new' | { id: string }>('list');
    const [error, setError] = useState('');
    const say = useCallback((e: unknown) => setError(typeof e === 'string' ? e : `${t.failed}: ${e instanceof Error ? e.message : e}`), [t]);
    useEffect(() => subscribeToLabelings(boardId, all => setSets(all.filter(isScreen)), say), [boardId]);

    const show = (next: typeof view) => { setError(''); setView(next); };
    const secondOf = (one: ScreenSet) => sets?.find(s => s.id === one.next);
    const opened = typeof view === 'object' ? sets?.find(s => s.id === view.id) : undefined;
    const remove = async (one: ScreenSet) => {
        if (!(await confirm({ message: t.sure, confirmLabel: t.remove, danger: true }))) return;
        setError('');
        const two = secondOf(one);
        try { if (two) await deleteLabeling(boardId, two); await deleteLabeling(boardId, one); } catch (e) { say(e); }
    };
    const mayRemove = (one: ScreenSet) => board.ownerId === uid || (one.createdBy === uid && (secondOf(one)?.createdBy ?? uid) === uid);

    return (
        <div className="space-y-3">
            {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
            {view === 'new' ? <NewReview board={board} settings={settings} channel={channel} papers={papers} t={t} onError={say} onDirty={onDirty} onDone={() => show('list')} />
                : opened ? (
                    <>
                        <button onClick={() => show('list')} className="text-xs text-indigo-300 hover:underline">← {t.back}</button>
                        <h3 className="font-bold text-white break-words">{opened.title}</h3>
                        <Review key={opened.id} board={board} settings={settings} channel={channel} one={opened} two={secondOf(opened)} uid={uid} t={t} onError={say} />
                    </>
                ) : (
                    <>
                        <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>
                        <button onClick={() => show('new')} className={`${main} text-xs`}>{t.create}</button>
                        {sets && !sets.length && <p className="text-slate-500">{t.empty}</p>}
                        <ul className="space-y-2">
                            {sets?.filter(s => s.screen.stage === 1).map(s => {
                                const now = secondOf(s) ?? s;
                                return (
                                    <li key={s.id} className="border border-slate-800 rounded-xl p-3">
                                        <p className="text-slate-100 break-words">{s.title}</p>
                                        <p className="text-xs text-slate-400 break-words">{t.records}: {s.count} · {t.stage[now.screen.stage]}{isOpen(now) ? '' : ` · ${now.raters.filter(r => !now.done.includes(r)).map(r => `${now.raterNames[now.raters.indexOf(r)]}: ${t.working}`).join(' · ')}`}</p>
                                        <div className="flex gap-4 mt-2 text-xs">
                                            <button onClick={() => show({ id: s.id })} className="text-indigo-300 hover:underline">{t.open}</button>
                                            {mayRemove(s) && <button onClick={() => remove(s)} className="text-rose-300 hover:underline">{t.remove}</button>}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                )}
        </div>
    );
};

export default PaperReview;
