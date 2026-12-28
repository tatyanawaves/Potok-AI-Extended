import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Board } from '../../types';
import { eraseHistory, eraseKnowledge, exportBoard } from '../../services/boardData';
import { RETENTION_DAYS, RETENTION_PAUSE, RetentionDays, cleanRetention, isStuck } from '../../services/retentionCore';
import { setRetention, stopRetention } from '../../services/retention';
import { schedulesAvailable } from '../../services/schedules';
import { useConfirm } from '../Confirm';

/** Where a board's data is, how to take it away, and for the owner how to erase it. */

const TEXT = {
    en: {
        heading: 'Board data', close: 'Close', where: 'Where it is kept',
        places: 'Messages, notes, documents and analyses are in Google Firestore, attached files in Cloudflare R2. Board members can see them, and whoever runs the service has technical access: there is no end-to-end encryption. What a bot works with also goes to the AI provider of the person who called it.',
        take: 'Download', takeHint: 'One ZIP: messages, notes, documents as passages, analyses, papers, decisions, finished labelling, calculations, tasks and schedules, as readable text and as JSON. Bot connection addresses are left out. The archive is not encrypted.',
        files: 'With attached files (up to 200 MB)', download: 'Download archive', stop: 'Stop', collecting: 'Collecting', saved: 'The archive is ready.',
        missing: (n: number) => `Files not included: ${n}. They are listed in data/about.json.`,
        erase: 'Erase', eraseHint: 'Without a term below, data stays until you erase it. It cannot be restored, and it does not remove archives already downloaded or what AI providers have kept. Papers, decisions, labelling sets and calculations are removed in their own windows.',
        older: 'Messages', ages: { 365: 'older than a year', 90: 'older than 90 days', 30: 'older than 30 days', 0: 'all' },
        eraseMessages: 'Erase messages', eraseDocs: 'Erase documents', docsHint: 'The whole knowledge base with its analyses', erasing: 'Erasing…', erased: 'Erased.',
        sureMessages: (what: string) => `Erase messages (${what}) in every channel, with their files, notes and finished tasks? All channel summaries go too. This cannot be undone.`,
        sureDocs: 'Erase every document of the knowledge base and all analyses? This cannot be undone.', failed: 'It did not work', again: 'Part may already be erased; it is safe to repeat.',
        term: 'Erase by term', off: 'off', terms: { 30: '30 days', 90: '90 days', 180: 'half a year', 365: 'a year', 1095: '3 years' }, setTerm: 'Turn on', newTerm: 'Change', stopTerm: 'Turn off',
        termHint: 'Off by default. When on, the server erases messages past the term, once a week and with no one asked again: in every channel, with their files, notes and finished tasks. A channel’s summary goes when any of its messages do. Documents, papers, decisions, labelling, screening and calculations stay. For this the server keeps your sign-in, encrypted, until you turn it off.',
        sureTerm: (what: string, date: string) => `Erase messages older than ${what} automatically? The first time is ${date}, then every week. What is erased cannot be restored. Until that date you can download the archive or turn this off.`,
        on: (what: string, date: string) => `Messages older than ${what} are erased by the server. Next time: ${date}.`, stuck: 'The date has passed and nothing was erased, most likely because the owner’s sign-in has ended. The owner should turn it on again.', termOff: 'Erasing by term is off.', termOn: 'Erasing by term is on.'
    },
    ru: {
        heading: 'Данные доски', close: 'Закрыть', where: 'Где они хранятся',
        places: 'Сообщения, заметки, документы и разборы лежат в Google Firestore, вложенные файлы — в Cloudflare R2. Их видят участники доски, а у того, кто обслуживает сервис, есть технический доступ: сквозного шифрования нет. То, с чем работает бот, уходит и ИИ-провайдеру того, кто его вызвал.',
        take: 'Забрать', takeHint: 'Один ZIP: сообщения, заметки, документы по фрагментам, разборы, статьи, решения, законченная разметка, расчёты, задачи и расписания, в виде обычного текста и JSON. Адреса подключений ботов в архив не попадают. Архив не зашифрован.',
        files: 'Вместе с вложенными файлами (до 200 МБ)', download: 'Скачать архив', stop: 'Остановить', collecting: 'Собираю', saved: 'Архив готов.',
        missing: (n: number) => `Не вошло файлов: ${n}. Их список — в data/about.json.`,
        erase: 'Стереть', eraseHint: 'Если срок ниже не задан, данные хранятся, пока вы их не удалите. Вернуть стёртое нельзя. Уже скачанные архивы и то, что сохранили ИИ-провайдеры, останется. Статьи, решения, наборы разметки и расчёты убираются в своих окнах.',
        older: 'Сообщения', ages: { 365: 'старше года', 90: 'старше 90 дней', 30: 'старше 30 дней', 0: 'все' },
        eraseMessages: 'Стереть сообщения', eraseDocs: 'Стереть документы', docsHint: 'Вся база знаний вместе с разборами', erasing: 'Стираю…', erased: 'Стёрто.',
        sureMessages: (what: string) => `Стереть сообщения (${what}) во всех каналах вместе с файлами, заметками и завершёнными задачами? Сводки каналов тоже удалятся целиком. Вернуть их будет нельзя.`,
        sureDocs: 'Стереть все документы базы знаний и все разборы? Вернуть их будет нельзя.', failed: 'Не получилось', again: 'Часть могла уже стереться, повторить безопасно.',
        term: 'Удаление по сроку', off: 'выключено', terms: { 30: '30 дней', 90: '90 дней', 180: 'полгода', 365: 'год', 1095: '3 года' }, setTerm: 'Включить', newTerm: 'Изменить', stopTerm: 'Выключить',
        termHint: 'По умолчанию выключено. Если включить, сервер раз в неделю, уже не спрашивая, стирает сообщения старше срока: во всех каналах, вместе с файлами, заметками и завершёнными задачами. Сводка канала удаляется, если в нём стёрто хоть одно сообщение. Документы, статьи, решения, разметка, отбор и расчёты остаются. Для этого сервер хранит право входа от вашего имени в зашифрованном виде, пока вы не выключите.',
        sureTerm: (what: string, date: string) => `Стирать сообщения автоматически, срок хранения: ${what}? Первый раз ${date}, затем каждую неделю. Вернуть стёртое будет нельзя. До этой даты можно скачать архив или всё выключить.`,
        on: (what: string, date: string) => `Сервер стирает старые сообщения. Срок хранения: ${what}. Следующий раз: ${date}.`, stuck: 'Дата прошла, а стирания не было: скорее всего, закончился вход владельца доски. Владельцу нужно включить удаление заново.', termOff: 'Удаление по сроку выключено.', termOn: 'Удаление по сроку включено.'
    },
    kk: {
        heading: 'Тақта деректері', close: 'Жабу', where: 'Қайда сақталады',
        places: 'Хабарламалар, жазбалар, құжаттар мен талдаулар Google Firestore-да, тіркелген файлдар Cloudflare R2-де сақталады. Оларды тақта қатысушылары көреді, ал сервисті жүргізетін адамның техникалық қолжетімділігі бар: өтпелі шифрлау жоқ. Бот жұмыс істейтін мәтін оны шақырған адамның AI провайдеріне де жіберіледі.',
        take: 'Жүктеп алу', takeHint: 'Бір ZIP: хабарламалар, жазбалар, үзінділерге бөлінген құжаттар, талдаулар, мақалалар, шешімдер, аяқталған белгілеу, есептеулер, тапсырмалар мен кестелер, қарапайым мәтін және JSON түрінде. Боттардың қосылу мекенжайлары кірмейді. Мұрағат шифрланбаған.',
        files: 'Тіркелген файлдармен бірге (200 МБ дейін)', download: 'Мұрағатты жүктеу', stop: 'Тоқтату', collecting: 'Жинап жатырмын', saved: 'Мұрағат дайын.',
        missing: (n: number) => `Кірмеген файлдар: ${n}. Тізімі data/about.json ішінде.`,
        erase: 'Өшіру', eraseHint: 'Төменде мерзім қойылмаса, деректер сіз өшіргенше сақталады. Өшірілгенді қайтару мүмкін емес. Жүктеп алынған мұрағаттар мен AI провайдерлері сақтағандар қалады. Мақалалар, шешімдер, белгілеу жинақтары және есептеулер өз терезелерінде жойылады.',
        older: 'Хабарламалар', ages: { 365: 'бір жылдан ескі', 90: '90 күннен ескі', 30: '30 күннен ескі', 0: 'барлығы' },
        eraseMessages: 'Хабарламаларды өшіру', eraseDocs: 'Құжаттарды өшіру', docsHint: 'Бүкіл білім қоры талдауларымен бірге', erasing: 'Өшіріп жатырмын…', erased: 'Өшірілді.',
        sureMessages: (what: string) => `Барлық арналардағы хабарламаларды (${what}) файлдарымен, жазбалармен және аяқталған тапсырмалармен бірге өшіру керек пе? Арна түйіндемелері де толық өшеді. Қайтару мүмкін емес.`,
        sureDocs: 'Білім қорының барлық құжаттары мен талдауларын өшіру керек пе? Қайтару мүмкін емес.', failed: 'Орындалмады', again: 'Бір бөлігі өшіп қойған болуы мүмкін, қайталау қауіпсіз.',
        term: 'Мерзім бойынша өшіру', off: 'өшірулі', terms: { 30: '30 күн', 90: '90 күн', 180: 'жарты жыл', 365: 'бір жыл', 1095: '3 жыл' }, setTerm: 'Қосу', newTerm: 'Өзгерту', stopTerm: 'Тоқтату',
        termHint: 'Әдепкіде өшірулі. Қосылса, сервер аптасына бір рет, қайта сұрамай, мерзімінен ескі хабарламаларды өшіреді: барлық арнада, файлдарымен, жазбалармен және аяқталған тапсырмалармен бірге. Арнада бір хабарлама өшсе де, оның түйіндемесі де өшеді. Құжаттар, мақалалар, шешімдер, белгілеу, іріктеу және есептеулер қалады. Ол үшін сервер сіздің атыңыздан кіру құқығын шифрланған түрде сіз тоқтатқанша сақтайды.',
        sureTerm: (what: string, date: string) => `Хабарламаларды автоматты түрде өшіру керек пе? Сақтау мерзімі: ${what}. Алғаш рет ${date}, одан кейін апта сайын. Өшірілгенді қайтару мүмкін емес. Осы күнге дейін мұрағатты жүктеп алуға немесе тоқтатуға болады.`,
        on: (what: string, date: string) => `Сервер ескі хабарламаларды өшіреді. Сақтау мерзімі: ${what}. Келесі жолы: ${date}.`, stuck: 'Күні өтті, бірақ ештеңе өшірілмеді: тақта иесінің кіруі аяқталған болуы мүмкін. Иесі қайта қосуы керек.', termOff: 'Мерзім бойынша өшіру тоқтатылды.', termOn: 'Мерзім бойынша өшіру қосылды.'
    }
};
const AGES = [365, 90, 30, 0] as const;

const dateOf = (at: number, language: string) =>
    new Date(at).toLocaleDateString(language === 'kk' ? 'kk-KZ' : language === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');

/** What members read about the board's term; null when there is none. */
export const retentionNotice = (board: Board, language: string): string | null => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const kept = cleanRetention(board.retention);
    return kept && (isStuck(kept, Date.now()) ? t.stuck : t.on(t.terms[kept.days], dateOf(kept.nextAt, language)));
};

const BoardData: React.FC<{ board: Board, isOwner: boolean, language: string, onClose: () => void }> = ({ board, isOwner, language, onClose }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const [withFiles, setWithFiles] = useState(true);
    const [age, setAge] = useState<typeof AGES[number]>(365);
    const [busy, setBusy] = useState<'export' | 'erase' | 'term' | null>(null);
    const kept = cleanRetention(board.retention);
    const [term, setTerm] = useState<RetentionDays>(kept?.days ?? 365);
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

    const changeTerm = async (days: RetentionDays | null) => {
        if (days && !(await confirm({ message: t.sureTerm(t.terms[days], dateOf(Date.now() + RETENTION_PAUSE, language)), confirmLabel: t.setTerm, danger: true }))) return;
        setBusy('term'); setError(''); setNote('');
        try {
            await (days ? setRetention(board.id!, days) : stopRetention(board.id!));
            setNote(days ? t.termOn : t.termOff);
        } catch (e) { setError(`${t.failed}: ${e instanceof Error ? e.message : e}`); }
        finally { setBusy(null); }
    };
    const notice = retentionNotice(board, language);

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
                    {(notice || (isOwner && schedulesAvailable())) && (
                        <section>
                            <h4 className={heading}>{t.term}{notice ? '' : `: ${t.off}`}</h4>
                            {notice && <p className="text-xs leading-relaxed mb-2 text-amber-300">{notice}</p>}
                            {isOwner && <>
                                <p className="text-xs leading-relaxed mb-3">{t.termHint}</p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <select value={term} onChange={e => setTerm(Number(e.target.value) as RetentionDays)} disabled={Boolean(busy)} aria-label={t.term} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-2 text-xs text-slate-200">
                                        {RETENTION_DAYS.map(days => <option key={days} value={days}>{t.terms[days]}</option>)}
                                    </select>
                                    <button disabled={Boolean(busy) || (kept?.days === term && !isStuck(kept, Date.now()))} className={danger} onClick={() => changeTerm(term)}>{kept ? t.newTerm : t.setTerm}</button>
                                    {board.retention && <button disabled={Boolean(busy)} className="px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40" onClick={() => changeTerm(null)}>{t.stopTerm}</button>}
                                </div>
                            </>}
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
