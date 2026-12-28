import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Board } from '../../types';
import { auth } from '../../services/firebase';
import { KnowledgeDoc } from '../../services/knowledgeCore';
import { subscribeToKnowledge } from '../../services/knowledge';
import { MAX_NOTE, MAX_PAPERS, Paper, PaperData, cleanPaper, doiOf, parseLibrary, skippedIn, toBibtex } from '../../services/papersCore';
import { addPapers, deletePaper, lookUpDoi, markRead, savePaper, subscribeToPapers } from '../../services/papers';
import { safeName } from '../../services/boardExportCore';
import { RichText, parseRichText } from '../RichText';
import FormulaButton from '../FormulaButton';
import { Hint } from '../Learning';
import { useConfirm } from '../Confirm';
import { decodeText } from '../../services/labelingCore';
import PaperReview from './PaperReview';
import PaperWatch, { WatchPlace } from './PaperWatch';

/** The board's shared list of papers: added by DOI or from Zotero, marked as read, with notes. */

const TEXT = {
    en: {
        list: 'Library', watch: 'New papers', review: 'Screening', leave: 'Close without saving the new review?', heading: 'Papers', close: 'Close', placeholder: 'DOI, doi.org or arXiv link, or a title', add: 'Add', import: 'Import file', export: 'Download .bib',
        hint: 'Import reads BibTeX, RIS and CSL JSON, which Zotero and Mendeley export, PubMed files (.nbib) and CSV tables. The board’s bots can find papers and notes here. A DOI is looked up in the public Crossref and DataCite registries.',
        working: 'Working…', notFound: 'This DOI is not in Crossref or DataCite. Check it, or type the title instead.', noDoi: 'There is no DOI in this link. Paste the DOI or the title.',
        nothing: 'No papers found in this file. BibTeX, RIS, CSL JSON, PubMed (.nbib) and CSV are supported.', big: 'The file is larger than 5 MB.',
        result: (a: number, d: number, n: number) => `Added: ${a}.${d ? ` Already here: ${d}.` : ''}${n ? ` Did not fit: ${n}, a board holds ${MAX_PAPERS}.` : ''}`, skipped: (n: number) => ` Left out, without a title: ${n}.`,
        search: 'Search', unread: 'Not read by me', empty: 'No papers yet. Add the first one by its DOI.', none: 'Nothing matches.', read: 'I have read it', readBy: 'Read by',
        details: 'Note and document', note: 'Shared note: any member of the board can change it', save: 'Save', saved: 'Saved.', document: 'Document in the knowledge base', noDocument: 'not linked',
        remove: 'Remove', sure: (t: string) => `Remove “${t}” from the library, with its note?`, failed: 'It did not work', abstract: 'Abstract'
    },
    ru: {
        list: 'Библиотека', watch: 'Слежение', review: 'Отбор', leave: 'Закрыть и не сохранять новый обзор?', heading: 'Статьи', close: 'Закрыть', placeholder: 'DOI, ссылка doi.org или arXiv, либо название', add: 'Добавить', import: 'Загрузить файл', export: 'Скачать .bib',
        hint: 'Из файла читаются BibTeX, RIS и CSL JSON, их выгружают Zotero и Mendeley, а также файлы PubMed (.nbib) и таблицы CSV. Боты доски могут находить здесь статьи и заметки. Данные по DOI берутся из открытых справочников Crossref и DataCite.',
        working: 'Выполняю…', notFound: 'Такого DOI нет в Crossref и DataCite. Проверьте его или впишите название.', noDoi: 'В этой ссылке нет DOI. Вставьте DOI или название.',
        nothing: 'В файле не нашлось статей. Подходят BibTeX, RIS, CSL JSON, PubMed (.nbib) и CSV.', big: 'Файл больше 5 МБ.',
        result: (a: number, d: number, n: number) => `Добавлено: ${a}.${d ? ` Уже были: ${d}.` : ''}${n ? ` Не поместилось: ${n}, доска вмещает ${MAX_PAPERS}.` : ''}`, skipped: (n: number) => ` Пропущено без названия: ${n}.`,
        search: 'Поиск', unread: 'Не прочитанные мной', empty: 'Статей пока нет. Добавьте первую по её DOI.', none: 'Ничего не подходит.', read: 'Прочитано мной', readBy: 'Прочитали',
        details: 'Заметка и документ', note: 'Общая заметка: её может изменить любой участник доски', save: 'Сохранить', saved: 'Сохранено.', document: 'Документ в базе знаний', noDocument: 'не связан',
        remove: 'Убрать', sure: (t: string) => `Убрать «${t}» из библиотеки вместе с заметкой?`, failed: 'Не получилось', abstract: 'Аннотация'
    },
    kk: {
        list: 'Кітапхана', watch: 'Бақылау', review: 'Іріктеу', leave: 'Жаңа шолуды сақтамай жабу керек пе?', heading: 'Мақалалар', close: 'Жабу', placeholder: 'DOI, doi.org не arXiv сілтемесі, немесе атауы', add: 'Қосу', import: 'Файл жүктеу', export: '.bib жүктеп алу',
        hint: 'Файлдан Zotero мен Mendeley шығаратын BibTeX, RIS және CSL JSON, сондай-ақ PubMed файлдары (.nbib) мен CSV кестелері оқылады. Тақта боттары осындағы мақалалар мен жазбаларды таба алады. DOI деректері Crossref және DataCite ашық анықтамалықтарынан алынады.',
        working: 'Орындалуда…', notFound: 'Мұндай DOI Crossref пен DataCite-те жоқ. Оны тексеріңіз немесе атауын жазыңыз.', noDoi: 'Бұл сілтемеде DOI жоқ. DOI немесе атауын қойыңыз.',
        nothing: 'Файлда мақала табылмады. BibTeX, RIS, CSL JSON, PubMed (.nbib) және CSV жарайды.', big: 'Файл 5 МБ-тан үлкен.',
        result: (a: number, d: number, n: number) => `Қосылды: ${a}.${d ? ` Бұрыннан бар: ${d}.` : ''}${n ? ` Сыймады: ${n}, тақтаға ${MAX_PAPERS} сияды.` : ''}`, skipped: (n: number) => ` Атауы жоқ, өткізілді: ${n}.`,
        search: 'Іздеу', unread: 'Мен оқымағандар', empty: 'Әзірге мақала жоқ. Біріншісін DOI арқылы қосыңыз.', none: 'Ештеңе сәйкес келмейді.', read: 'Мен оқыдым', readBy: 'Оқығандар',
        details: 'Жазба және құжат', note: 'Ортақ жазба: оны тақтаның кез келген қатысушысы өзгерте алады', save: 'Сақтау', saved: 'Сақталды.', document: 'Білім қорындағы құжат', noDocument: 'байланыспаған',
        remove: 'Алып тастау', sure: (t: string) => `«${t}» мақаласын жазбасымен бірге кітапханадан алып тастау керек пе?`, failed: 'Орындалмады', abstract: 'Аңдатпа'
    }
};
type Words = typeof TEXT.ru;

const shortAuthors = (authors: string[]) =>
    authors.slice(0, 3).map(a => a.split(',')[0]).join(', ') + (authors.length > 3 ? ` +${authors.length - 3}` : '');

const PaperRow: React.FC<{ paper: Paper, board: Board, language?: string, documents: KnowledgeDoc[], t: Words, act: (action: () => Promise<unknown>, done?: string) => Promise<boolean>, onRemove: () => void }> = ({ paper, board, language, documents, t, act, onRemove }) => {
    const uid = auth.currentUser?.uid ?? '';
    const [open, setOpen] = useState(false);
    // null: not being edited, so the note shown stays the one others save.
    const [draft, setDraft] = useState<string | null>(null);
    const link = paper.doi ? `https://doi.org/${encodeURI(paper.doi)}` : paper.url;
    const readers = board.members.filter(m => paper.readBy.includes(m.id)).map(m => m.name);
    const linked = documents.find(d => d.id === paper.docId);
    return (
        <li className="border border-slate-800 rounded-xl p-3">
            <div className="flex gap-3 items-start">
                <div className="flex-1 min-w-0">
                    {link
                        ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-slate-100 hover:underline break-words">{paper.title}</a>
                        : <span className="text-slate-100 break-words">{paper.title}</span>}
                    <p className="text-xs text-slate-400 break-words">{[shortAuthors(paper.authors), paper.venue, paper.year].filter(Boolean).join(' · ')}</p>
                    {readers.length > 0 && <p className="text-xs text-emerald-300/80 break-words">{t.readBy}: {readers.join(', ')}</p>}
                    {linked && <p className="text-xs text-slate-400 break-words">📄 {linked.title}</p>}
                    {!open && paper.note && <p className="text-xs text-amber-200/80 mt-1 truncate">{paper.note}</p>}
                </div>
                {(paper.addedBy === uid || board.ownerId === uid) && (
                    <button onClick={onRemove} className="text-slate-500 hover:text-rose-300" title={t.remove} aria-label={`${t.remove}: ${paper.title}`}>✕</button>
                )}
            </div>
            <div className="flex flex-wrap gap-4 mt-2 text-xs">
                <label className="flex items-center gap-2">
                    <input type="checkbox" checked={paper.readBy.includes(uid)} onChange={e => { const read = e.target.checked; act(() => markRead(board.id!, paper.id, read)); }} />{t.read}
                </label>
                <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-indigo-300 hover:underline">{t.details}</button>
            </div>
            {open && (
                <div className="mt-3 space-y-3 text-xs">
                    {paper.abstract && <p className="text-slate-400 leading-relaxed"><b>{t.abstract}.</b> {paper.abstract}</p>}
                    <div><label className="block">{t.note}
                        <textarea id={`paper-note-${paper.id}`} value={draft ?? paper.note} maxLength={MAX_NOTE} rows={3} onChange={e => setDraft(e.target.value)}
                            className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200" />
                    </label>
                        <FormulaButton fieldId={`paper-note-${paper.id}`} value={draft ?? paper.note} onChange={setDraft} maxLength={MAX_NOTE} language={language} /></div>
                    {parseRichText(draft ?? paper.note).some(s => s.kind === 'math' || s.kind === 'diagram') && <div className="whitespace-pre-wrap break-words text-slate-200"><RichText text={draft ?? paper.note} /></div>}
                    {draft !== null && draft !== paper.note && (
                        <button onClick={async () => { if (await act(() => savePaper(board.id!, paper.id, { note: draft.trim() }), t.saved)) setDraft(null); }}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500">{t.save}</button>
                    )}
                    <label className="flex flex-wrap items-center gap-2">{t.document}
                        <select value={linked ? paper.docId : ''} onChange={e => { const docId = e.target.value; act(() => savePaper(board.id!, paper.id, { docId }), t.saved); }}
                            className="max-w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-slate-200">
                            <option value="">{t.noDocument}</option>
                            {documents.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                        </select>
                    </label>
                </div>
            )}
        </li>
    );
};

const PaperLibrary: React.FC<{ board: Board, place: WatchPlace, start?: 'list' | 'review', onClose: () => void }> = ({ board, place, start = 'list', onClose }) => {
    const { language, agentName: userName } = place.settings;
    const [tab, setTab] = useState<'list' | 'watch' | 'review'>(start);
    const [dirty, setDirty] = useState(false);
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const [papers, setPapers] = useState<Paper[] | null>(null);
    const [documents, setDocuments] = useState<KnowledgeDoc[]>([]);
    const [entry, setEntry] = useState('');
    const [search, setSearch] = useState('');
    const [unread, setUnread] = useState(false);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const file = useRef<HTMLInputElement>(null);
    const uid = auth.currentUser?.uid ?? '';

    useEffect(() => subscribeToPapers(board.id!, setPapers, e => setError(e.message)), [board.id]);
    useEffect(() => subscribeToKnowledge(board.id!, setDocuments), [board.id]);

    const mayLeave = async () => !dirty || await confirm({ message: t.leave, confirmLabel: t.close, danger: true });

    const act = async (action: () => Promise<unknown>, done = ''): Promise<boolean> => {
        setError(''); setNote('');
        try { await action(); setNote(done); return true; }
        catch (e) { setError(`${t.failed}: ${e instanceof Error ? e.message : e}`); return false; }
    };

    /** Runs a step that finds papers and adds them; a string is a reason to show. */
    const skipped = useRef(0);
    const addFrom = async (find: () => Promise<PaperData[] | string>): Promise<boolean> => {
        if (!papers) return false;
        setBusy(true); setError(''); setNote(t.working); skipped.current = 0;
        try {
            const found = await find();
            if (typeof found === 'string') { setNote(''); setError(found); return false; }
            const r = await addPapers(board.id!, found, papers, userName);
            setNote(t.result(r.added, r.duplicates, r.noRoom) + (skipped.current ? t.skipped(skipped.current) : ''));
            return true;
        } catch (e) {
            setNote(''); setError(`${t.failed}: ${e instanceof Error ? e.message : e}`);
            return false;
        } finally { setBusy(false); }
    };

    const add = async () => {
        const text = entry.trim();
        if (!text) return;
        const ok = await addFrom(async () => {
            const doi = doiOf(text);
            if (doi) { const paper = await lookUpDoi(doi); return paper ? [paper] : t.notFound; }
            if (/^https?:/i.test(text)) return t.noDoi;
            return [cleanPaper({ title: text })!];
        });
        if (ok) setEntry('');
    };

    const importFile = (chosen: File | undefined) => chosen && addFrom(async () => {
        if (chosen.size > 5 * 1024 * 1024) return t.big;
        const text = decodeText(await chosen.arrayBuffer());
        const found = parseLibrary(text);
        skipped.current = skippedIn(text, found);
        return found.length ? found : t.nothing;
    }).finally(() => { if (file.current) file.current.value = ''; });

    const download = () => {
        const url = URL.createObjectURL(new Blob([toBibtex(papers ?? [])], { type: 'application/x-bibtex;charset=utf-8' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: `${safeName(board.name)}.bib` });
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };

    const wanted = search.trim().toLowerCase();
    const shown = (papers ?? []).filter(p => (!unread || !p.readBy.includes(uid))
        && (!wanted || [p.title, ...p.authors, p.venue, p.year, p.doi, p.note].join(' ').toLowerCase().includes(wanted)));
    const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';

    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 space-y-3">
                    <div className="flex items-start gap-3">
                        <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{t.heading}{papers ? ` · ${papers.length}` : ''} {tab === 'watch' ? <Hint id="paper-watch" /> : tab === 'review' ? <Hint id="paper-review" /> : <Hint id="papers" />}</h3>
                        <button onClick={async () => { if (await mayLeave()) onClose(); }} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                    </div>
                    <div className="flex gap-2 text-xs">
                        {(['list', 'watch', 'review'] as const).map(name => (
                            <button key={name} onClick={async () => { if (await mayLeave()) setTab(name); }} aria-pressed={tab === name}
                                className={`px-3 py-1.5 rounded-lg border ${tab === name ? 'border-indigo-500/50 bg-indigo-950/40 text-indigo-200' : 'border-slate-700 text-slate-400 hover:text-slate-200'}`}>{t[name]}</button>
                        ))}
                    </div>
                    {tab === 'list' && <>
                    <form onSubmit={e => { e.preventDefault(); add(); }} className="flex gap-2">
                        <input value={entry} onChange={e => setEntry(e.target.value)} placeholder={t.placeholder} aria-label={t.placeholder} maxLength={500}
                            className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-200 placeholder:text-slate-500" />
                        <button disabled={busy || !papers || !entry.trim()} className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40">{t.add}</button>
                    </form>
                    <div className="flex flex-wrap gap-2 text-xs">
                        <input ref={file} type="file" accept=".bib,.bibtex,.ris,.nbib,.json,.csv,.tsv,.txt" className="hidden" onChange={e => importFile(e.target.files?.[0])} />
                        <button onClick={() => file.current?.click()} disabled={busy || !papers} className={plain}>{t.import}</button>
                        <button onClick={download} disabled={!papers?.length} className={plain}>{t.export}</button>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>
                    <p role="status" className="text-xs text-emerald-300">{note}</p>
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                    </>}
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {tab === 'watch' ? <PaperWatch board={board} {...place} />
                        : tab === 'review' ? <PaperReview board={board} settings={place.settings} channel={place.channels.find(c => c.id === place.channelId) ?? { id: '', name: '' }} papers={papers ?? []} onDirty={setDirty} /> : <>
                    {papers && papers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search}
                                className="flex-1 min-w-[9rem] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-200 placeholder:text-slate-500" />
                            <label className="flex items-center gap-2"><input type="checkbox" checked={unread} onChange={e => setUnread(e.target.checked)} />{t.unread}</label>
                        </div>
                    )}
                    {papers && !shown.length && <p className="text-slate-500">{papers.length ? t.none : t.empty}</p>}
                    <ul className="space-y-2">
                        {shown.map(p => (
                            <PaperRow language={language} key={p.id} paper={p} board={board} documents={documents} t={t} act={act}
                                onRemove={async () => { if (await confirm({ message: t.sure(p.title), confirmLabel: t.remove, danger: true })) act(() => deletePaper(board.id!, p.id)); }} />
                        ))}
                    </ul>
                    </>}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default PaperLibrary;
