import React, { useEffect, useState } from 'react';
import { AISettings, Board } from '../../types';
import { auth } from '../../services/firebase';
import { Schedule, STEP_MINUTES, describeSchedule } from '../../services/schedule';
import { FoundPaper, MAX_QUERY, SOURCES, WatchSource, cleanWatch } from '../../services/paperWatchCore';
import { createSchedule, deleteSchedule, schedulesAvailable, searchPapers, setScheduleEnabled, subscribeToSchedules } from '../../services/schedules';
import { useConfirm } from '../Confirm';
import FoundPapers from './FoundPapers';

/** Watches for new papers: what to look for, when, and in which channel to post what is found. */

const TEXT = {
    en: {
        hint: 'The server looks in arXiv and Crossref on schedule and posts only new papers to the channel. If there are none, it writes nothing. The query itself goes to these registries: do not put unpublished ideas in it.',
        query: 'Topic, for example: "graph neural" drug', how: 'A paper has to contain every word. Put an exact phrase in quotes. arXiv understands English; in Crossref many records have only a title.',
        where: 'Where to look', time: 'When', every: { all: 'every day', work: 'on weekdays', week: 'on Mondays' }, channel: 'Channel',
        bot: 'Ask a bot', noBot: 'no bot, just the list', ask: 'What to ask the bot', askDefault: 'Say in one line per paper what it adds to our topic, and which to read first.',
        botNote: 'The bot replies on your key. It sees titles and the start of abstracts, and cannot use connected services in these replies, only save notes to board memory.',
        test: 'Test the query', testing: 'Searching, this can take half a minute…', month: (n: number) => n ? `Found over the last month: ${n}.` : 'Nothing over the last month. Try fewer words.', noAnswer: (s: string) => `No answer from ${s}.`,
        start: 'Watch', started: 'Watching.', none: 'No watches yet.', pause: 'Pause', resume: 'Resume', remove: 'Delete', sure: 'Delete this watch?',
        checked: 'checked', never: 'not checked yet', server: 'Watching needs the server, and it is not connected.', failed: 'It did not work'
    },
    ru: {
        hint: 'Сервер по расписанию ищет в arXiv и Crossref и пишет в канал только о новых статьях. Если их нет, он молчит. Сам запрос уходит в эти справочники: не вписывайте в него неопубликованные идеи.',
        query: 'Тема, например: "graph neural" drug', how: 'В статье должны быть все слова запроса. Точную фразу возьмите в кавычки. arXiv понимает английский, в Crossref у многих записей есть только название.',
        where: 'Где искать', time: 'Когда', every: { all: 'каждый день', work: 'по будням', week: 'по понедельникам' }, channel: 'Канал',
        bot: 'Спросить бота', noBot: 'без бота, только список', ask: 'Что попросить у бота', askDefault: 'Скажи по одной строке, что каждая статья даёт нашей теме и какую читать первой.',
        botNote: 'Бот отвечает на вашем ключе. Он видит названия и начало аннотаций, подключённые сервисы в этих ответах ему недоступны, только заметки в память доски.',
        test: 'Проверить запрос', testing: 'Ищу, это может занять полминуты…', month: (n: number) => n ? `Нашлось за последний месяц: ${n}.` : 'За последний месяц ничего. Попробуйте меньше слов.', noAnswer: (s: string) => `Не ответили: ${s}.`,
        start: 'Следить', started: 'Слежение включено.', none: 'Слежения пока нет.', pause: 'Пауза', resume: 'Включить', remove: 'Удалить', sure: 'Удалить это слежение?',
        checked: 'проверено', never: 'ещё не проверялось', server: 'Слежение работает на сервере, а он не подключён.', failed: 'Не получилось'
    },
    kk: {
        hint: 'Сервер кесте бойынша arXiv пен Crossref-тен іздеп, арнаға тек жаңа мақалаларды жазады. Жаңасы болмаса, үндемейді. Сұраудың өзі осы анықтамалықтарға жіберіледі: оған жарияланбаған идеяларды жазбаңыз.',
        query: 'Тақырып, мысалы: "graph neural" drug', how: 'Мақалада сұраудың барлық сөзі болуы керек. Дәл тіркесті тырнақшаға алыңыз. arXiv ағылшынша түсінеді, Crossref-те көп жазбаның тек атауы бар.',
        where: 'Қайдан іздеу', time: 'Қашан', every: { all: 'күн сайын', work: 'жұмыс күндері', week: 'дүйсенбі сайын' }, channel: 'Арна',
        bot: 'Боттан сұрау', noBot: 'ботсыз, тек тізім', ask: 'Боттан не сұрау керек', askDefault: 'Әр мақала тақырыбымызға не беретінін бір жолмен айтып, қайсысын бірінші оқу керегін көрсет.',
        botNote: 'Бот сіздің кілтіңізбен жауап береді. Ол атаулар мен аңдатпаның басын көреді, бұл жауаптарда қосылған сервистерді пайдалана алмайды, тек тақта жадына жазба қалдыра алады.',
        test: 'Сұрауды тексеру', testing: 'Іздеп жатырмын, жарты минуттай алуы мүмкін…', month: (n: number) => n ? `Соңғы айда табылды: ${n}.` : 'Соңғы айда ештеңе жоқ. Сөзді азайтып көріңіз.', noAnswer: (s: string) => `Жауап бермеді: ${s}.`,
        start: 'Бақылау', started: 'Бақылау қосылды.', none: 'Әзірге бақылау жоқ.', pause: 'Кідірту', resume: 'Қосу', remove: 'Жою', sure: 'Бұл бақылауды жою керек пе?',
        checked: 'тексерілді', never: 'әлі тексерілмеген', server: 'Бақылау серверде жұмыс істейді, ал ол қосылмаған.', failed: 'Орындалмады'
    }
};
const LABEL = { arxiv: 'arXiv', crossref: 'Crossref' };
const DAYS = { all: [], work: [1, 2, 3, 4, 5], week: [1] } as Record<'all' | 'work' | 'week', number[]>;

export interface WatchPlace {
    settings: AISettings;
    channels: { id: string, name: string }[];
    channelId: string;
    /** Bots that can answer on the server. */
    bots: string[];
    pro: boolean;
    onProRequired: () => void;
}

const PaperWatch: React.FC<WatchPlace & { board: Board }> = ({ board, settings, channels, channelId, bots, pro, onProRequired }) => {
    const language = settings.language || 'ru';
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const confirm = useConfirm();
    const uid = auth.currentUser?.uid;
    const [watches, setWatches] = useState<Schedule[]>([]);
    const [query, setQuery] = useState('');
    const [sources, setSources] = useState<WatchSource[]>([...SOURCES]);
    const [time, setTime] = useState('09:00');
    const [days, setDays] = useState<keyof typeof DAYS>('work');
    const [channel, setChannel] = useState(channelId || channels[0]?.id || '');
    const [bot, setBot] = useState('');
    const [ask, setAsk] = useState(t.askDefault);
    const [found, setFound] = useState<FoundPaper[]>([]);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');

    useEffect(() => subscribeToSchedules(board.id!, all => setWatches(all.filter(s => s.watch))), [board.id]);

    const watch = cleanWatch({ query, sources });
    const run = async (action: () => Promise<string>, working = '') => {
        if (!pro) { onProRequired(); return; }
        setBusy(true); setError(''); setNote(working);
        try { setNote(await action()); }
        catch (e) { setNote(''); setError(`${t.failed}: ${e instanceof Error ? e.message : e}`); }
        finally { setBusy(false); }
    };
    const act = (action: Promise<unknown>) => { setError(''); action.catch(e => setError(`${t.failed}: ${e instanceof Error ? e.message : e}`)); };

    const test = () => run(async () => {
        setFound([]);
        const result = await searchPapers(watch!);
        setFound(result.papers);
        return [t.month(result.count), result.failed.length ? t.noAnswer(result.failed.map(s => LABEL[s]).join(', ')) : ''].filter(Boolean).join(' ');
    }, t.testing);

    const start = () => run(async () => {
        const [h, m] = time.split(':').map(Number);
        await createSchedule(board.id!, {
            watch: watch!, bot, text: bot ? ask.trim() || t.askDefault : watch!.query,
            // The server looks at the clock every STEP_MINUTES.
            time: `${String(h).padStart(2, '0')}:${String(m - m % STEP_MINUTES).padStart(2, '0')}`, days: DAYS[days],
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
            channelId: channel, channelName: channels.find(c => c.id === channel)?.name ?? '', createdByName: settings.agentName || 'User'
        }, settings);
        setQuery(''); setFound([]);
        return t.started;
    });

    const field = 'bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-slate-200';
    if (!schedulesAvailable()) return <p className="text-slate-500">{t.server}</p>;
    return (
        <div className="space-y-4 text-xs">
            <p className="text-slate-400 leading-relaxed">{t.hint}</p>
            <ul className="space-y-2">
                {!watches.length && <li className="text-slate-500">{t.none}</li>}
                {watches.map(w => (
                    <li key={w.id} className={`border border-slate-800 rounded-xl p-3 ${w.enabled ? '' : 'opacity-60'}`}>
                        <p className="text-sm text-slate-100 break-words">{w.watch!.query}</p>
                        <p className="text-slate-400 break-words">
                            {[w.watch!.sources.map(s => LABEL[s]).join(', '), describeSchedule(w, language), `#${w.channelName}`, w.bot && `@${w.bot}`, w.createdByName].filter(Boolean).join(' · ')}
                        </p>
                        <p className="text-slate-500">{w.lastRunAt ? `${t.checked} ${new Date(w.lastRunAt).toLocaleString(language)}` : t.never}</p>
                        {w.lastError && <p className="text-rose-300 break-words">{/: no answer$/.test(w.lastError) ? t.noAnswer(w.lastError.replace(/: no answer$/, '')) : w.lastError}</p>}
                        <div className="flex gap-4 mt-1.5">
                            {w.createdBy === uid && <button onClick={() => act(setScheduleEnabled(board.id!, w.id, !w.enabled))} className="text-indigo-300 hover:underline">{w.enabled ? t.pause : t.resume}</button>}
                            {(w.createdBy === uid || board.ownerId === uid) && (
                                <button onClick={async () => { if (await confirm({ message: t.sure, confirmLabel: t.remove, danger: true })) act(deleteSchedule(board.id!, w.id)); }} className="text-rose-300 hover:underline">{t.remove}</button>
                            )}
                        </div>
                    </li>
                ))}
            </ul>

            <form onSubmit={e => { e.preventDefault(); start(); }} className="border border-slate-700 rounded-xl p-3 space-y-3">
                <input value={query} onChange={e => setQuery(e.target.value)} maxLength={MAX_QUERY} placeholder={t.query} aria-label={t.query} className={`${field} w-full text-sm placeholder:text-slate-500`} />
                <p className="text-slate-500 leading-relaxed">{t.how}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span>{t.where}:</span>
                    {SOURCES.map(s => (
                        <label key={s} className="flex items-center gap-1.5">
                            <input type="checkbox" checked={sources.includes(s)} onChange={() => setSources(now => now.includes(s) ? now.filter(x => x !== s) : [...now, s])} />{LABEL[s]}
                        </label>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span>{t.time}:</span>
                    <select value={days} onChange={e => setDays(e.target.value as keyof typeof DAYS)} aria-label={t.time} className={field}>
                        {(Object.keys(DAYS) as (keyof typeof DAYS)[]).map(d => <option key={d} value={d}>{t.every[d]}</option>)}
                    </select>
                    <input type="time" step={STEP_MINUTES * 60} value={time} onChange={e => setTime(e.target.value || '09:00')} aria-label={t.time} className={field} />
                    <label className="flex items-center gap-2 min-w-0">{t.channel}
                        <select value={channel} onChange={e => setChannel(e.target.value)} className={`${field} min-w-0`}>{channels.map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}</select>
                    </label>
                </div>
                <label className="flex flex-wrap items-center gap-2">{t.bot}
                    <select value={bot} onChange={e => setBot(e.target.value)} className={`${field} max-w-full`}>
                        <option value="">{t.noBot}</option>
                        {bots.map(b => <option key={b} value={b}>@{b}</option>)}
                    </select>
                </label>
                {bot && (
                    <label className="block">{t.ask}
                        <textarea value={ask} onChange={e => setAsk(e.target.value)} maxLength={500} rows={2} className={`${field} mt-1 w-full`} />
                        <span className="text-slate-500">{t.botNote}</span>
                    </label>
                )}
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={test} disabled={busy || !watch} className="px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40">{t.test}</button>
                    <button disabled={busy || !watch || !channel} className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40">{t.start}</button>
                </div>
                <p role="status" className="text-emerald-300">{note}</p>
                {error && <p role="alert" className="text-rose-300 break-words">{error}</p>}
                {found.length > 0 && <FoundPapers boardId={board.id!} papers={found} language={language} userName={settings.agentName} />}
            </form>
        </div>
    );
};

export default PaperWatch;
