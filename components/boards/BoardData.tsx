import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Board } from '../../types';
import { eraseHistory, eraseKnowledge, exportBoard } from '../../services/boardData';
import { useConfirm } from '../Confirm';

/** Where a board's data is, how to take it away, and for the owner how to erase it. */

const TEXT = {
    en: {
        heading: 'Board data', close: 'Close', where: 'Where it is kept',
        places: 'Messages, notes, documents and analyses are in Google Firestore, attached files in Cloudflare R2. Board members can see them, and whoever runs the service has technical access: there is no end-to-end encryption. What a bot works with also goes to the AI provider of the person who called it.',
        take: 'Download', takeHint: 'One ZIP: messages, notes, documents as passages, analyses, papers, decisions, finished labelling, calculations, tasks and schedules, as readable text and as JSON. Bot connection addresses are left out. The archive is not encrypted.',
        files: 'With attached files (up to 200 MB)', download: 'Download archive', stop: 'Stop', collecting: 'Collecting', saved: 'The archive is ready.',
        missing: (n: number) => `Files not included: ${n}. They are listed in data/about.json.`,
        erase: 'Erase', eraseHint: 'Nothing is erased by itself: data stays until you erase it. It cannot be restored, and it does not remove archives already downloaded or what AI providers have kept. Papers, decisions, labelling sets and calculations are removed in their own windows.',
        older: 'Messages', ages: { 365: 'older than a year', 90: 'older than 90 days', 30: 'older than 30 days', 0: 'all' },
        eraseMessages: 'Erase messages', eraseDocs: 'Erase documents', docsHint: 'The whole knowledge base with its analyses', erasing: 'Erasing…', erased: 'Erased.',
        sureMessages: (what: string) => `Erase messages (${what}) in every channel, with their files, notes and finished tasks? All channel summaries go too. This cannot be undone.`,
        sureDocs: 'Erase every document of the knowledge base and all analyses? This cannot be undone.', failed: 'It did not work', again: 'Part may already be erased; it is safe to repeat.'
    },
    ru: {
        heading: 'Данные доски', close: 'Закрыть', where: 'Где они хранятся',
        places: 'Сообщения, заметки, документы и разборы лежат в Google Firestore, вложенные файлы — в Cloudflare R2. Их видят участники доски, а у того, кто обслуживает сервис, есть технический доступ: сквозного шифрования нет. То, с чем работает бот, уходит и ИИ-провайдеру того, кто его вызвал.',
        take: 'Забрать', takeHint: 'Один ZIP: сообщения, заметки, документы по фрагментам, разборы, статьи, решения, законченная разметка, расчёты, задачи и расписания, в виде обычного текста и JSON. Адреса подключений ботов в архив не попадают. Архив не зашифрован.',
        files: 'Вместе с вложенными файлами (до 200 МБ)', download: 'Скачать архив', stop: 'Остановить', collecting: 'Собираю', saved: 'Архив готов.',
        missing: (n: number) => `Не вошло файлов: ${n}. Их список — в data/about.json.`,
        erase: 'Стереть', eraseHint: 'Само ничего не стирается: данные хранятся, пока вы их не удалите. Вернуть стёртое нельзя. Уже скачанные архивы и то, что сохранили ИИ-провайдеры, останется. Статьи, решения, наборы разметки и расчёты убираются в своих окнах.',
        older: 'Сообщения', ages: { 365: 'старше года', 90: 'старше 90 дней', 30: 'старше 30 дней', 0: 'все' },
        eraseMessages: 'Стереть сообщения', eraseDocs: 'Стереть документы', docsHint: 'Вся база знаний вместе с разборами', erasing: 'Стираю…', erased: 'Стёрто.',
        sureMessages: (what: string) => `Стереть сообщения (${what}) во всех каналах вместе с файлами, заметками и завершёнными задачами? Сводки каналов тоже удалятся целиком. Вернуть их будет нельзя.`,
        sureDocs: 'Стереть все документы базы знаний и все разборы? Вернуть их будет нельзя.', failed: 'Не получилось', again: 'Часть могла уже стереться, повторить безопасно.'
    },
    kk: {
        heading: 'Тақта деректері', close: 'Жабу', where: 'Қайда сақталады',
        places: 'Хабарламалар, жазбалар, құжаттар мен талдаулар Google Firestore-да, тіркелген файлдар Cloudflare R2-де сақталады. Оларды тақта қатысушылары көреді, ал сервисті жүргізетін адамның техникалық қолжетімділігі бар: өтпелі шифрлау жоқ. Бот жұмыс істейтін мәтін оны шақырған адамның AI провайдеріне де жіберіледі.',
        take: 'Жүктеп алу', takeHint: 'Бір ZIP: хабарламалар, жазбалар, үзінділерге бөлінген құжаттар, талдаулар, мақалалар, шешімдер, аяқталған белгілеу, есептеулер, тапсырмалар мен кестелер, қарапайым мәтін және JSON түрінде. Боттардың қосылу мекенжайлары кірмейді. Мұрағат шифрланбаған.',
        files: 'Тіркелген файлдармен бірге (200 МБ дейін)', download: 'Мұрағатты жүктеу', stop: 'Тоқтату', collecting: 'Жинап жатырмын', saved: 'Мұрағат дайын.',
        missing: (n: number) => `Кірмеген файлдар: ${n}. Тізімі data/about.json ішінде.`,
        erase: 'Өшіру', eraseHint: 'Ештеңе өздігінен өшпейді: деректер сіз өшіргенше сақталады. Өшірілгенді қайтару мүмкін емес. Жүктеп алынған мұрағаттар мен AI провайдерлері сақтағандар қалады. Мақалалар, шешімдер, белгілеу жинақтары және есептеулер өз терезелерінде жойылады.',
        older: 'Хабарламалар', ages: { 365: 'бір жылдан ескі', 90: '90 күннен ескі', 30: '30 күннен ескі', 0: 'барлығы' },
        eraseMessages: 'Хабарламаларды өшіру', eraseDocs: 'Құжаттарды өшіру', docsHint: 'Бүкіл білім қоры талдауларымен бірге', erasing: 'Өшіріп жатырмын…', erased: 'Өшірілді.',
        sureMessages: (what: string) => `Барлық арналардағы хабарламаларды (${what}) файлдарымен, жазбалармен және аяқталған тапсырмалармен бірге өшіру керек пе? Арна түйіндемелері де толық өшеді. Қайтару мүмкін емес.`,
        sureDocs: 'Білім қорының барлық құжаттары мен талдауларын өшіру керек пе? Қайтару мүмкін емес.', failed: 'Орындалмады', again: 'Бір бөлігі өшіп қойған болуы мүмкін, қайталау қауіпсіз.'
    }
};
const AGES = [365, 90, 30, 0] as const;

const BoardData: React.FC<{ board: Board, isOwner: boolean, language: string, onClose: () => void }> = ({ board, isOwner, language, onClose }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const [withFiles, setWithFiles] = useState(true);
    const [age, setAge] = useState<typeof AGES[number]>(365);
    const [busy, setBusy] = useState<'export' | 'erase' | null>(null);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const running = useRef<AbortController | null>(null);
    useEffect(() => () => running.current?.abort(), []);

    const download = async () => {
        const control = running.current = new AbortController();
        setBusy('export'); setError(''); setNote(`${t.collecting}…`);
        try {
            const { blob, name, missing } = await exportBoard(board, withFiles, control.signal, step => setNote(`${t.collecting}: ${step}`));
            const url = URL.createObjectURL(blob);
            const link = Object.assign(document.createElement('a'), { href: url, download: name });
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
            setNote(`${t.saved}${missing ? ` ${t.missing(missing)}` : ''}`);
        } catch (e) {
            setNote('');
            if (!control.signal.aborted) setError(`${t.failed}: ${e instanceof Error ? e.message : e}`);
        } finally { setBusy(null); }
    };

    const erase = async (question: string, label: string, action: () => Promise<void>) => {
        if (!(await confirm({ message: question, confirmLabel: label, danger: true }))) return;
        setBusy('erase'); setError(''); setNote(t.erasing);
        try { await action(); setNote(t.erased); }
        catch (e) { setNote(''); setError(`${t.failed}: ${String(e instanceof Error ? e.message : e).replace(/\.$/, '')}. ${t.again}`); }
        finally { setBusy(null); }
    };

    const heading = 'text-xs font-bold text-indigo-300 mb-1.5';
    const danger = 'px-3 py-2 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-950/40 disabled:opacity-40';
    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 flex items-start gap-3">
                    <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{t.heading}: {board.name}</h3>
                    <button onClick={onClose} disabled={busy === 'erase'} className="text-slate-400 hover:text-white disabled:opacity-40" aria-label={t.close}>✕</button>
                </div>
                <div className="p-4 space-y-5">
                    <section><h4 className={heading}>{t.where}</h4><p className="text-xs leading-relaxed">{t.places}</p></section>
                    <section>
                        <h4 className={heading}>{t.take}</h4>
                        <p className="text-xs leading-relaxed mb-2">{t.takeHint}</p>
                        <label className="flex items-center gap-2 text-xs mb-3">
                            <input type="checkbox" checked={withFiles} onChange={e => setWithFiles(e.target.checked)} disabled={Boolean(busy)} />{t.files}
                        </label>
                        {busy === 'export'
                            ? <button onClick={() => running.current?.abort()} className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">{t.stop}</button>
                            : <button onClick={download} disabled={Boolean(busy)} className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40">{t.download}</button>}
                    </section>
                    {isOwner && (
                        <section>
                            <h4 className="text-xs font-bold text-rose-300 mb-1.5">{t.erase}</h4>
                            <p className="text-xs leading-relaxed mb-3">{t.eraseHint}</p>
                            <div className="flex flex-wrap items-center gap-2 mb-3">
                                <label className="flex items-center gap-2 text-xs">{t.older}
                                    <select value={age} onChange={e => setAge(Number(e.target.value) as typeof age)} disabled={Boolean(busy)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-slate-200">
                                        {AGES.map(days => <option key={days} value={days}>{t.ages[days]}</option>)}
                                    </select>
                                </label>
                                <button disabled={Boolean(busy)} className={danger}
                                    onClick={() => erase(t.sureMessages(t.ages[age]), t.eraseMessages, () => eraseHistory(board, Date.now() - age * 86400000))}>{t.eraseMessages}</button>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs">{t.docsHint}</span>
                                <button disabled={Boolean(busy)} className={danger} onClick={() => erase(t.sureDocs, t.eraseDocs, () => eraseKnowledge(board))}>{t.eraseDocs}</button>
                            </div>
                        </section>
                    )}
                    <p role="status" className="text-xs text-emerald-300 break-words">{note}</p>
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default BoardData;
