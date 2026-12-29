import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AISettings, Board } from '../../types';
import { auth } from '../../services/firebase';
import { uploadAttachment } from '../../services/attachments';
import { sendMessage } from '../../services/boards';
import { dateText } from '../../services/dateText';
import {
    KaggleRun, KaggleStatus, MAX_CODE, MAX_DATASETS, Machine, Quota, RunOutput, datasetsOf, isOver, maxMinutes, notebookOf
} from '../../services/kaggleCore';
import {
    NewAttempt, NewRun, SignIn, SignInAgain, checkRun, codeOfRun, confirmSignIn, forgetRun, kaggleStatus, listRuns, runFile, signInToKaggle, signOutOfKaggle, startRun
} from '../../services/kaggle';
import { Hint } from '../Learning';
import { useConfirm } from '../Confirm';

/** Python runs on a person's own Kaggle account, and their results put into the channel. */

const TEXT = {
    ru: {
        heading: 'Расчёты Kaggle', button: 'Kaggle', close: 'Закрыть', back: 'Все запуски', loading: 'Загружаю…', failed: 'Не получилось',
        hint: 'Код выполняется на серверах Kaggle под вашим аккаунтом и тратит ваши бесплатные часы. Список запусков видите только вы, пока не отправите результат в канал.',
        connect: 'Подключить Kaggle', again: 'Войти заново', connectHint: 'Войдёте на сайте Kaggle под своим аккаунтом. Пароль сервис не видит.',
        access: 'Kaggle даёт только полный доступ к аккаунту. Сервис использует его лишь для запусков из этого окна и тех, что просят боты и разрешаете вы. Доступ хранится на сервере зашифрованным.',
        terms: 'По условиям Kaggle пользоваться им можно только для себя и не в коммерческих целях.', openSignIn: 'Открыть вход Kaggle', step1: 'Откройте вход, войдите и разрешите доступ. Kaggle покажет код.', step2: 'Скопируйте код и вставьте сюда в течение 10 минут.', pasted: 'Код с сайта Kaggle', confirm: 'Готово',
        account: 'Аккаунт', signOut: 'Отключить', signOutSure: 'Отключить Kaggle? Идущие расчёты продолжатся, но увидеть их здесь можно будет только после нового входа.',
        gpu: 'Видеокарта (GPU)', tpu: 'Ускоритель TPU', cpu: 'Процессор', left: 'осталось', of: 'из', h: 'ч', resets: 'Обновится', noQuota: 'Kaggle не сообщил остаток часов.',
        create: 'Новый запуск', empty: 'Запусков пока нет.', title: 'Название', titleEg: 'Обучение модели, вариант 2', code: 'Код на Python', openFile: 'Открыть .py или .ipynb', sample: 'Вставить пример',
        isNotebook: 'Блокнот Jupyter', machine: 'На чём считать', minutes: 'Остановить через, минут', limit: (n: number) => `не больше ${n}`,
        data: 'Наборы данных Kaggle', dataEg: 'автор/набор', dataHint: 'Необязательно. Файлы появятся в папке /kaggle/input. Свои данные сначала загрузите на Kaggle как закрытый набор.',
        internet: 'Доступ в интернет (нужен для установки библиотек; Kaggle может попросить подтвердить телефон)', leaves: 'Код уйдёт на Kaggle и сохранится там закрытым блокнотом. Не отправляйте конфиденциальное.', start: 'Запустить', starting: 'Запускаю…', byBot: 'запустил бот',
        noCode: 'Вставьте код.', longCode: 'Код длиннее 500 000 знаков.', badBook: 'Это не похоже на блокнот .ipynb.', badData: 'Не похоже на набор данных Kaggle', manyData: 'Не больше 10 наборов.', badMinutes: 'Проверьте время.',
        states: { queued: 'в очереди', running: 'считается', done: 'готово', failed: 'ошибка', stopped: 'остановлен' },
        started: 'Запущен', open: 'Открыть', onKaggle: 'Открыть на Kaggle', stopHint: 'Остановить раньше можно на странице Kaggle. Окно можно закрыть: расчёт продолжится.',
        refresh: 'Обновить', log: 'Журнал', noLog: 'Журнал пуст.', files: 'Файлы результата', noFiles: 'Файлов нет. Чтобы получить файл, сохраните его в коде в папку /kaggle/working.', more: 'Файлов больше, остальные на странице Kaggle.', download: 'Скачать',
        share: 'Отправить в канал', shareHint: 'В канал попадут код, журнал и отмеченные файлы, до 10 МБ каждый. Их увидят все участники.', shared: 'Отправлено в канал', noChannel: 'Откройте канал, чтобы отправить результат.', tooMany: 'Не больше 8 файлов за раз.',
        repeat: 'Взять код для нового запуска', forget: 'Убрать из списка', forgetSure: 'Убрать запуск из списка? На Kaggle блокнот останется.',
        isPublic: 'Этот блокнот на Kaggle виден всем. Откройте его там и сделайте закрытым.', missing: 'Kaggle не нашёл наборы', leave: 'Запуск не отправлен. Закрыть и потерять введённое?', leaveYes: 'Закрыть', result: 'Расчёт Kaggle'
    },
    en: {
        heading: 'Kaggle runs', button: 'Kaggle', close: 'Close', back: 'All runs', loading: 'Loading…', failed: 'It did not work',
        hint: 'The code runs on Kaggle under your own account and uses your free hours. Only you see this list until you send a result to the channel.',
        connect: 'Connect Kaggle', again: 'Sign in again', connectHint: 'You sign in on Kaggle’s site with your own account. This service never sees the password.',
        access: 'Kaggle offers only full access to an account. The service uses it solely for runs from this window and those bots ask for and you allow. The access is kept encrypted on the server.',
        terms: 'Kaggle’s terms allow only personal, non-commercial use.', openSignIn: 'Open the Kaggle sign-in', step1: 'Open the sign-in, sign in and allow access. Kaggle will show a code.', step2: 'Copy the code and paste it here within 10 minutes.', pasted: 'Code from Kaggle', confirm: 'Done',
        account: 'Account', signOut: 'Disconnect', signOutSure: 'Disconnect Kaggle? Runs under way go on, but you will see them here only after signing in again.',
        gpu: 'Graphics card (GPU)', tpu: 'TPU accelerator', cpu: 'Processor', left: 'left:', of: 'of', h: 'h', resets: 'Renews', noQuota: 'Kaggle did not say how many hours are left.',
        create: 'New run', empty: 'No runs yet.', title: 'Name', titleEg: 'Model training, variant 2', code: 'Python code', openFile: 'Open .py or .ipynb', sample: 'Insert an example',
        isNotebook: 'Jupyter notebook', machine: 'Run on', minutes: 'Stop after, minutes', limit: (n: number) => `at most ${n}`,
        data: 'Kaggle datasets', dataEg: 'owner/dataset', dataHint: 'Optional. The files appear in /kaggle/input. Upload your own data to Kaggle as a private dataset first.',
        internet: 'Internet access (needed to install libraries; Kaggle may ask you to confirm a phone number)', leaves: 'The code goes to Kaggle and is kept there as a private notebook. Do not send anything confidential.', start: 'Run', starting: 'Starting…', byBot: 'started by a bot',
        noCode: 'Add the code.', longCode: 'The code is longer than 500,000 characters.', badBook: 'This does not look like an .ipynb notebook.', badData: 'This does not look like a Kaggle dataset', manyData: 'At most 10 datasets.', badMinutes: 'Check the time.',
        states: { queued: 'queued', running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' },
        started: 'Started', open: 'Open', onKaggle: 'Open on Kaggle', stopHint: 'To stop it earlier, use its Kaggle page. You can close this window: the run goes on.',
        refresh: 'Refresh', log: 'Log', noLog: 'The log is empty.', files: 'Result files', noFiles: 'No files. To get one, save it from the code into /kaggle/working.', more: 'There are more files; the rest are on the Kaggle page.', download: 'Download',
        share: 'Send to the channel', shareHint: 'The channel gets the code, the log and the ticked files, up to 10 MB each. Every member will see them.', shared: 'Sent to the channel', noChannel: 'Open a channel to send the result.', tooMany: 'At most 8 files at a time.',
        repeat: 'Use the code for a new run', forget: 'Remove from the list', forgetSure: 'Remove this run from the list? The notebook stays on Kaggle.',
        isPublic: 'Anyone can see this notebook on Kaggle. Open it there and make it private.', missing: 'Kaggle did not find the datasets', leave: 'The run was not started. Close and lose what you entered?', leaveYes: 'Close', result: 'Kaggle run'
    },
    kk: {
        heading: 'Kaggle есептеулері', button: 'Kaggle', close: 'Жабу', back: 'Барлық іске қосулар', loading: 'Жүктелуде…', failed: 'Орындалмады',
        hint: 'Код Kaggle серверлерінде сіздің аккаунтыңызбен орындалады және тегін сағаттарыңызды жұмсайды. Нәтижені арнаға жібергенше, тізімді тек сіз көресіз.',
        connect: 'Kaggle қосу', again: 'Қайта кіру', connectHint: 'Kaggle сайтында өз аккаунтыңызбен кіресіз. Сервис құпиясөзді көрмейді.',
        access: 'Kaggle аккаунтқа тек толық рұқсат береді. Сервис оны осы терезедегі және боттар сұрап, сіз рұқсат берген іске қосулар үшін ғана қолданады. Рұқсат серверде шифрланып сақталады.',
        terms: 'Kaggle шарттары бойынша оны тек өзіңіз үшін және коммерциялық емес мақсатта қолдануға болады.', openSignIn: 'Kaggle кіру бетін ашу', step1: 'Кіру бетін ашып, кіріңіз және рұқсат беріңіз. Kaggle код көрсетеді.', step2: 'Кодты көшіріп, 10 минут ішінде осы жерге қойыңыз.', pasted: 'Kaggle сайтындағы код', confirm: 'Дайын',
        account: 'Аккаунт', signOut: 'Ажырату', signOutSure: 'Kaggle ажыратылсын ба? Жүріп жатқан есептеулер жалғасады, бірақ оларды мұнда қайта кіргеннен кейін ғана көресіз.',
        gpu: 'Бейнекарта (GPU)', tpu: 'TPU үдеткіші', cpu: 'Процессор', left: 'қалды:', of: '/', h: 'сағ', resets: 'Жаңарады', noQuota: 'Kaggle қалған сағат санын хабарламады.',
        create: 'Жаңа іске қосу', empty: 'Әзірге іске қосулар жоқ.', title: 'Атауы', titleEg: 'Модельді оқыту, 2-нұсқа', code: 'Python коды', openFile: '.py немесе .ipynb ашу', sample: 'Мысал қою',
        isNotebook: 'Jupyter блокноты', machine: 'Неде есептеу керек', minutes: 'Неше минуттан кейін тоқтату', limit: (n: number) => `ең көбі ${n}`,
        data: 'Kaggle деректер жинақтары', dataEg: 'автор/жинақ', dataHint: 'Міндетті емес. Файлдар /kaggle/input қалтасында пайда болады. Өз деректеріңізді алдымен Kaggle-ға жабық жинақ ретінде жүктеңіз.',
        internet: 'Интернетке рұқсат (кітапханаларды орнатуға керек; Kaggle телефонды растауды сұрауы мүмкін)', leaves: 'Код Kaggle-ға жіберіліп, сонда жабық блокнот ретінде сақталады. Құпия нәрсені жібермеңіз.', start: 'Іске қосу', starting: 'Іске қосылуда…', byBot: 'бот іске қосты',
        noCode: 'Кодты қойыңыз.', longCode: 'Код 500 000 таңбадан ұзын.', badBook: 'Бұл .ipynb блокнотына ұқсамайды.', badData: 'Kaggle деректер жинағына ұқсамайды', manyData: 'Ең көбі 10 жинақ.', badMinutes: 'Уақытты тексеріңіз.',
        states: { queued: 'кезекте', running: 'есептелуде', done: 'дайын', failed: 'қате', stopped: 'тоқтатылды' },
        started: 'Іске қосылды', open: 'Ашу', onKaggle: 'Kaggle-да ашу', stopHint: 'Ертерек тоқтату үшін Kaggle бетін ашыңыз. Терезені жабуға болады: есептеу жалғасады.',
        refresh: 'Жаңарту', log: 'Журнал', noLog: 'Журнал бос.', files: 'Нәтиже файлдары', noFiles: 'Файлдар жоқ. Файл алу үшін оны кодта /kaggle/working қалтасына сақтаңыз.', more: 'Файлдар бұдан көп, қалғандары Kaggle бетінде.', download: 'Жүктеп алу',
        share: 'Арнаға жіберу', shareHint: 'Арнаға код, журнал және белгіленген файлдар түседі, әрқайсысы 10 МБ-қа дейін. Оларды барлық қатысушы көреді.', shared: 'Арнаға жіберілді', noChannel: 'Нәтижені жіберу үшін арнаны ашыңыз.', tooMany: 'Бір жолы ең көбі 8 файл.',
        repeat: 'Кодты жаңа іске қосуға алу', forget: 'Тізімнен алып тастау', forgetSure: 'Іске қосу тізімнен алынсын ба? Блокнот Kaggle-да қалады.',
        isPublic: 'Бұл блокнотты Kaggle-да бәрі көреді. Оны сонда ашып, жабық етіңіз.', missing: 'Kaggle мына жинақтарды таппады', leave: 'Іске қосу жіберілмеді. Жауып, енгізгенді жоғалтасыз ба?', leaveYes: 'Жабу', result: 'Kaggle есептеуі'
    }
};
type Words = typeof TEXT.ru;
const wordsOf = (language?: string): Words => TEXT[language as keyof typeof TEXT] || TEXT.ru;
export const kaggleButton = (language?: string): string => wordsOf(language).button;

const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
const main = 'px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40';
const field = 'w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200';
const CHECK_EVERY = 20_000;
const MAX_SHARED = 8;

const SAMPLE = `import numpy as np
import matplotlib.pyplot as plt

rng = np.random.default_rng(1)
means = [rng.normal(0, 1, 30).mean() for _ in range(10_000)]
print("SD of the mean:", round(float(np.std(means)), 4))

plt.hist(means, bins=50)
plt.savefig("/kaggle/working/means.png", dpi=150)
`;

const TYPES: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    csv: 'text/csv', txt: 'text/plain', log: 'text/plain', md: 'text/markdown', py: 'text/x-python', json: 'application/json', ipynb: 'application/json', pdf: 'application/pdf'
};
const asFile = (name: string, content: Blob | string): File =>
    new File([content], name.split('/').pop() || 'file', { type: TYPES[name.split('.').pop()!.toLowerCase()] || 'application/octet-stream' });

const hours = (n: number) => String(Math.round(n * 10) / 10);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');

const TONE: Record<KaggleRun['state'], string> = {
    queued: 'text-slate-300', running: 'text-cyan-300', done: 'text-emerald-300', failed: 'text-rose-300', stopped: 'text-amber-300'
};
const SIGN: Record<KaggleRun['state'], string> = { queued: '…', running: '▶', done: '✓', failed: '✕', stopped: '■' };
const State: React.FC<{ t: Words, run: KaggleRun }> = ({ t, run }) => <span className={TONE[run.state]}>{SIGN[run.state]} {t.states[run.state]}</span>;

const Left: React.FC<{ t: Words, label: string, quota?: Quota }> = ({ t, label, quota }) => {
    if (!quota) return null;
    const left = Math.max(0, quota.total - quota.used);
    return (
        <div className="flex-1 min-w-[10rem] space-y-1">
            <p className="text-xs">{label}: {t.left} <b className="text-white">{hours(left)}</b> {t.of} {hours(quota.total)} {t.h}</p>
            <div className="h-1.5 rounded bg-slate-800" aria-hidden="true"><div className="h-full rounded bg-cyan-500" style={{ width: `${quota.total ? Math.min(100, left / quota.total * 100) : 0}%` }} /></div>
        </div>
    );
};

type Draft = Omit<NewRun, 'id' | 'datasets'> & { data: string };
const EMPTY: Draft = { title: '', code: '', notebook: false, machine: 'cpu', internet: false, minutes: 60, data: '' };

const Form: React.FC<{ t: Words, from: Draft, onDirty: (dirty: boolean) => void, onStart: (run: NewRun) => Promise<void> }> = ({ t, from, onDirty, onStart }) => {
    const [draft, setDraft] = useState(from);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    // One per form, not per press: a second press after a lost answer must not start a second run.
    const id = useRef(newId());
    const change = (next: Partial<Draft>) => { setDraft(d => ({ ...d, ...next })); onDirty(true); setProblem(''); };

    const read = async (file?: File) => {
        if (!file) return;
        const text = await file.text();
        const title = draft.title || file.name.replace(/\.\w+$/, '');
        if (!/\.ipynb$/i.test(file.name)) return change({ code: text, notebook: false, title });
        const book = notebookOf(text);
        if (book) change({ code: book, notebook: true, title }); else setProblem(t.badBook);
    };
    const submit = async () => {
        const { good, bad } = datasetsOf(draft.data);
        const { data, ...rest } = draft;
        const wrong = !draft.code.trim() ? t.noCode : draft.code.length > MAX_CODE ? t.longCode : draft.notebook && !notebookOf(draft.code) ? t.badBook
            : bad.length ? `${t.badData}: ${bad.join(', ')}` : good.length > MAX_DATASETS ? t.manyData
                : !(draft.minutes >= 1 && draft.minutes <= maxMinutes(draft.machine)) ? t.badMinutes : '';
        if (wrong) return setProblem(wrong);
        setBusy(true);
        try { await onStart({ ...rest, id: id.current, datasets: good }); }
        catch (e) { setProblem(e instanceof Error ? e.message : t.failed); setBusy(false); }
    };

    return (
        <div className="space-y-3">
            <label className="block space-y-1"><span className="text-xs text-slate-400">{t.title}</span>
                <input className={field} value={draft.title} maxLength={120} placeholder={t.titleEg} onChange={e => change({ title: e.target.value })} /></label>
            <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <label htmlFor="kaggle-code" className="text-slate-400">{t.code}{draft.notebook && ` · ${t.isNotebook}`}</label>
                    <label className="text-indigo-300 hover:underline cursor-pointer">{t.openFile}
                        <input type="file" accept=".py,.ipynb" className="sr-only" onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} /></label>
                    {!draft.code && <button onClick={() => change({ code: SAMPLE, notebook: false })} className="text-indigo-300 hover:underline">{t.sample}</button>}
                </div>
                <textarea id="kaggle-code" className={`${field} font-mono text-xs h-56`} spellCheck={false} value={draft.code}
                    onChange={e => change({ code: e.target.value, ...(e.target.value.trim() ? {} : { notebook: false }) })} />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
                <label className="block space-y-1"><span className="text-xs text-slate-400">{t.machine}</span>
                    <select className={field} value={draft.machine} onChange={e => { const machine = e.target.value as Machine; change({ machine, minutes: Math.min(draft.minutes, maxMinutes(machine)) }); }}>
                        {(['cpu', 'gpu', 'tpu'] as const).map(m => <option key={m} value={m}>{t[m]}</option>)}
                    </select></label>
                <label className="block space-y-1"><span className="text-xs text-slate-400">{t.minutes} ({t.limit(maxMinutes(draft.machine))})</span>
                    <input type="number" min={1} max={maxMinutes(draft.machine)} className={field} value={draft.minutes || ''} onChange={e => change({ minutes: Math.round(Number(e.target.value)) })} /></label>
            </div>
            <label className="block space-y-1"><span className="text-xs text-slate-400">{t.data}</span>
                <input className={field} value={draft.data} placeholder={t.dataEg} onChange={e => change({ data: e.target.value })} />
                <span className="block text-xs text-slate-500">{t.dataHint}</span></label>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={draft.internet} onChange={e => change({ internet: e.target.checked })} />{t.internet}</label>
            <p className="text-xs text-amber-200">{t.leaves}</p>
            {problem && <p role="alert" className="text-xs text-rose-300 break-words">{problem}</p>}
            <button onClick={submit} disabled={busy} className={`${main} text-xs`}>{busy ? t.starting : t.start}</button>
        </div>
    );
};

interface Props { board: Board, settings: AISettings, channel: { id: string, name: string }, onClose: () => void }

const KaggleRuns: React.FC<Props> = ({ board, settings, channel, onClose }) => {
    const t = wordsOf(settings.language);
    const confirm = useConfirm();
    const boardId = board.id!;
    const [status, setStatus] = useState<KaggleStatus | null>(null);
    const [runs, setRuns] = useState<KaggleRun[] | null>(null);
    const [outputs, setOutputs] = useState<Record<string, RunOutput>>({});
    const [openId, setOpenId] = useState<string | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [dirty, setDirty] = useState(false);
    const [signIn, setSignIn] = useState<SignIn | null>(null);
    const [pasted, setPasted] = useState('');
    const [picked, setPicked] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    const fail = useCallback((e: unknown) => {
        if (!alive.current) return;
        if (e instanceof SignInAgain) setStatus({ connected: false });
        setError(e instanceof Error ? e.message : t.failed);
    }, [t]);
    const act = async (work: () => Promise<void>) => {
        setBusy(true); setError(''); setNotice('');
        try { await work(); } catch (e) { fail(e); } finally { if (alive.current) setBusy(false); }
    };

    const loadStatus = useCallback(async () => {
        const next = await kaggleStatus();
        if (!alive.current) return;
        setStatus(next);
    }, []);
    useEffect(() => {
        loadStatus().catch(fail);
        listRuns(boardId).then(list => { if (alive.current) setRuns(list); }).catch(fail);
    }, [boardId, loadStatus, fail]);

    const check = useCallback(async (id: string) => {
        const { run, output } = await checkRun(boardId, id);
        if (!alive.current) return;
        setRuns(list => (list ?? []).map(r => r.id === id ? run : r));
        if (output) setOutputs(all => ({ ...all, [id]: output }));
        if (isOver(run.state)) loadStatus().catch(() => { });
    }, [boardId, loadStatus]);

    const connected = Boolean(status?.connected);
    const waiting = useMemo(() => (runs ?? []).filter(r => !isOver(r.state)).map(r => r.id).join(','), [runs]);
    useEffect(() => {
        if (!connected || !waiting) return;
        const look = () => { if (!document.hidden) waiting.split(',').forEach(id => check(id).catch(fail)); };
        look();
        const timer = setInterval(look, CHECK_EVERY);
        return () => clearInterval(timer);
    }, [connected, waiting, check, fail]);

    const run = runs?.find(r => r.id === openId);
    const output = run && outputs[run.id];
    const show = (id: string | null) => {
        setError(''); setNotice(''); setPicked([]); setDraft(null); setDirty(false); setOpenId(id);
        const next = runs?.find(r => r.id === id);
        if (next && connected && isOver(next.state) && !outputs[next.id]) act(() => check(next.id));
    };
    const mayLeave = async () => !dirty || await confirm({ message: t.leave, confirmLabel: t.leaveYes, danger: true });
    const compose = (from: Draft) => { show(null); setDraft(from); };

    const connect = () => act(async () => { setPasted(''); setSignIn(await signInToKaggle()); });
    const finish = () => act(async () => {
        try {
            const next = await confirmSignIn(signIn!.attempt, pasted);
            if (alive.current) { setStatus(next); setSignIn(null); setPasted(''); }
        } catch (e) {
            if (e instanceof NewAttempt && alive.current) { setSignIn(null); setPasted(''); }
            throw e;
        }
    });
    const disconnect = async () => {
        if (!(await confirm({ message: t.signOutSure, confirmLabel: t.signOut, danger: true }))) return;
        act(async () => { await signOutOfKaggle(); setStatus({ connected: false }); setOutputs({}); });
    };
    const begin = async (wanted: NewRun) => {
        try {
            const started = await startRun(boardId, wanted);
            if (!alive.current) return;
            setRuns(list => [started, ...(list ?? []).filter(r => r.id !== started.id)]);
            show(null);
            setOpenId(started.id);
        } catch (e) {
            // The form stays, with everything typed in it.
            if (e instanceof SignInAgain) setStatus({ connected: false });
            throw e;
        }
    };
    const forget = async (id: string) => {
        if (!(await confirm({ message: t.forgetSure, confirmLabel: t.forget, danger: true }))) return;
        act(async () => { await forgetRun(boardId, id); setRuns(list => (list ?? []).filter(r => r.id !== id)); setOpenId(null); });
    };
    const download = (name: string) => act(async () => {
        const url = URL.createObjectURL(await runFile(boardId, run!.id, name));
        const a = document.createElement('a');
        a.href = url;
        a.download = name.split('/').pop()!;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
    const share = (of: KaggleRun, result: RunOutput) => act(async () => {
        const uid = auth.currentUser?.uid;
        if (!uid || !channel.id) throw new Error(t.noChannel);
        if (picked.length > MAX_SHARED) throw new Error(t.tooMany);
        const code = await codeOfRun(boardId, of.id);
        const files = [
            asFile(of.notebook ? 'code.ipynb' : 'code.py', code),
            ...(result.log ? [asFile('log.txt', result.log)] : []),
            ...await Promise.all(picked.map(async name => asFile(name, await runFile(boardId, of.id, name))))
        ];
        const attachments = await Promise.all(files.map(f => uploadAttachment({ boardId, channelId: channel.id }, f)));
        await sendMessage({
            boardId, channelId: channel.id, authorId: uid, authorName: settings.agentName || 'User',
            authorType: settings.userType === 'agent' ? 'agent' : 'human',
            // A title is not a call to anyone, whatever it says after an @.
            content: `🧮 ${t.result}: ${of.title.replace(/@/g, '@\u200b')}\n${t.states[of.state]} · ${t[of.machine]} · ${when(of.startedAt)}${of.datasets.length ? `\n${t.data}: ${of.datasets.join(', ')}` : ''}`,
            attachments
        });
        if (alive.current) { setNotice(`${t.shared} «${channel.name}»`); setPicked([]); }
    });
    const when = (at: number) => dateText(at, settings.language, { time: true });

    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 space-y-2">
                    <div className="flex items-start gap-3">
                        <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{run?.title ?? (draft ? t.create : t.heading)} <Hint id="kaggle" /></h3>
                        <button onClick={async () => { if (await mayLeave()) onClose(); }} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                    </div>
                    {run || draft ? <button onClick={async () => { if (await mayLeave()) show(null); }} className="text-xs text-indigo-300 hover:underline">← {t.back}</button>
                        : <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>}
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                    {notice && <p role="status" className="text-xs text-emerald-300 break-words">{notice}</p>}
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {!status && !error && <p className="text-slate-500">{t.loading}</p>}
                    {status && (!connected || signIn) && (
                        <div className="border border-slate-700 rounded-xl p-4 space-y-3">
                            <p>{t.connectHint}</p>
                            <p className="text-xs text-slate-400 leading-relaxed">{t.access} {t.terms}</p>
                            {signIn ? <>
                                <p className="text-xs">1. {t.step1}</p>
                                <a href={signIn.url} target="_blank" rel="noopener noreferrer" className={`${main} inline-block text-xs`}>{t.openSignIn}</a>
                                <p className="text-xs">2. {t.step2}</p>
                                <form className="flex gap-2" onSubmit={e => { e.preventDefault(); finish(); }}>
                                    <input className={`${field} min-w-0`} value={pasted} onChange={e => setPasted(e.target.value)} aria-label={t.pasted} placeholder={t.pasted} autoComplete="off" spellCheck={false} />
                                    <button disabled={busy || !pasted.trim()} className={`${main} text-xs`}>{t.confirm}</button>
                                </form>
                            </> : <button onClick={connect} disabled={busy} className={`${main} text-xs`}>{t.connect}</button>}
                        </div>
                    )}
                    {connected && !run && !draft && (
                        <div className="border border-slate-800 rounded-xl p-3 space-y-3">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                <span className="flex-1 break-all">{t.account}: <b className="text-white">{status!.account || '?'}</b></span>
                                {(status!.problem || !status!.account) && <button onClick={connect} disabled={busy} className="text-indigo-300 hover:underline">{t.again}</button>}
                                <button onClick={disconnect} disabled={busy} className="text-slate-400 hover:text-rose-300">{t.signOut}</button>
                            </div>
                            {status!.gpu || status!.tpu
                                ? <div className="flex flex-wrap gap-4"><Left t={t} label={t.gpu} quota={status!.gpu} /><Left t={t} label={t.tpu} quota={status!.tpu} /></div>
                                : <p className="text-xs text-slate-400">{t.noQuota} {status!.problem}</p>}
                            {status!.resetsAt && <p className="text-xs text-slate-500">{t.resets}: {when(status!.resetsAt)}</p>}
                        </div>
                    )}
                    {draft ? <Form t={t} from={draft} onDirty={setDirty} onStart={begin} /> : run ? (
                        <div className="space-y-4">
                            <div className="space-y-1 text-xs">
                                <p className="text-sm" role="status"><State t={t} run={run} /></p>
                                <p className="text-slate-400">{t.started}: {when(run.startedAt)} · {t[run.machine]}{run.datasets.length > 0 && ` · ${run.datasets.join(', ')}`}{run.byBot && ` · ${t.byBot}`}</p>
                                {run.failure && <p className="text-rose-300 whitespace-pre-wrap break-words">{run.failure}</p>}
                                {run.missing && <p className="text-amber-200 break-words">{t.missing}: {run.missing.join(', ')}</p>}
                                {run.isPrivate === false && <p role="alert" className="text-rose-300">{t.isPublic}</p>}
                                {!isOver(run.state) && <p className="text-slate-500">{t.stopHint}</p>}
                            </div>
                            <div className="flex flex-wrap gap-2 text-xs">
                                <a href={run.url} target="_blank" rel="noopener noreferrer" className={plain}>{t.onKaggle}</a>
                                {connected && <button onClick={() => act(() => check(run.id))} disabled={busy} className={plain}>{t.refresh}</button>}
                                {connected && <button disabled={busy} className={plain} onClick={() => act(async () => {
                                    const code = await codeOfRun(boardId, run.id);
                                    compose({ title: run.title, code, notebook: run.notebook, machine: run.machine, internet: run.internet, minutes: run.minutes, data: run.datasets.join(', ') });
                                })}>{t.repeat}</button>}
                                <button onClick={() => forget(run.id)} disabled={busy} className="px-3 py-2 text-rose-300 hover:underline">{t.forget}</button>
                            </div>
                            {output && <>
                                <section className="space-y-2">
                                    <h4 className="text-xs font-bold text-slate-200">{t.files}</h4>
                                    {!output.files.length && <p className="text-xs text-slate-500">{t.noFiles}</p>}
                                    <ul className="space-y-1">{output.files.map(name => (
                                        <li key={name} className="flex items-center gap-2 text-xs">
                                            <label className="flex-1 min-w-0 flex items-center gap-2 py-1"><input type="checkbox" checked={picked.includes(name)}
                                                onChange={e => setPicked(p => e.target.checked ? [...p, name] : p.filter(n => n !== name))} /><span className="break-all">{name}</span></label>
                                            <button onClick={() => download(name)} disabled={busy} className="text-indigo-300 hover:underline">{t.download}</button>
                                        </li>
                                    ))}</ul>
                                    {output.more && <p className="text-xs text-slate-500">{t.more}</p>}
                                </section>
                                <section className="space-y-2">
                                    <h4 className="text-xs font-bold text-slate-200">{t.log}</h4>
                                    {output.log ? <pre className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs max-h-64 overflow-auto whitespace-pre-wrap break-words" tabIndex={0}>{output.log}</pre>
                                        : <p className="text-xs text-slate-500">{t.noLog}</p>}
                                </section>
                                <section className="space-y-2 border-t border-slate-800 pt-3">
                                    <p className="text-xs text-slate-400">{channel.id ? t.shareHint : t.noChannel}</p>
                                    <button onClick={() => share(run, output)} disabled={busy || !channel.id} className={`${main} text-xs`}>{t.share}{channel.name && ` «${channel.name}»`}</button>
                                </section>
                            </>}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {connected && <button onClick={() => compose(EMPTY)} className={`${main} text-xs`}>{t.create}</button>}
                            {connected && runs && !runs.length && <p className="text-slate-500">{t.empty}</p>}
                            <ul className="space-y-2">{(runs ?? []).map(r => (
                                <li key={r.id} className="border border-slate-800 rounded-xl p-3 text-xs flex items-center gap-3">
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <p className="text-sm text-slate-100 break-words">{r.title}</p>
                                        <p className="text-slate-400"><State t={t} run={r} /> · {t[r.machine]} · {when(r.startedAt)}{r.byBot && ` · ${t.byBot}`}</p>
                                    </div>
                                    <button onClick={() => show(r.id)} className="text-indigo-300 hover:underline">{t.open}</button>
                                </li>
                            ))}</ul>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default KaggleRuns;
