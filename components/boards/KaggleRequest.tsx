import React, { useEffect, useState } from 'react';
import { KaggleStatus, askedRun } from '../../services/kaggleCore';
import { kaggleStatus } from '../../services/kaggle';
import type { CodeCheck } from '../../services/kaggleCheck';

/** What a bot wants to run on the person's Kaggle account, all of it, for them to read before saying yes. */

const TEXT = {
    ru: {
        wants: 'хочет запустить расчёт на вашем Kaggle.', untitled: 'Без названия', on: 'На чём', cpu: 'процессор', gpu: 'видеокарта (GPU)', tpu: 'ускоритель TPU',
        stop: 'Остановится через', min: 'мин', data: 'Наборы данных', none: 'нет', net: 'Интернет', yes: 'есть', no: 'нет', code: 'Код', lines: 'строк',
        left: (left: string, total: string) => `Осталось на этой неделе: ${left} из ${total} ч.`, off: 'Kaggle не подключён. Отклоните запрос, подключите его кнопкой «Kaggle» на доске и попросите бота ещё раз.',
        after: 'Код сохранится на Kaggle закрытым блокнотом. Результат бот прочтёт, когда его попросят, и ответ увидят все в канале. Остановить раньше можно только на странице Kaggle.',
        ask: 'Это разрешение на один запуск.', broken: 'Запрос пришёл повреждённым. Отклоните его.',
        faults: 'Проверка нашла в коде замечания. Лучше отклонить запрос и попросить бота их исправить:',
        clean: 'Проверка сравнила код с заданием и планом и замечаний не нашла. Её делала модель, она может ошибаться.',
        unchecked: 'Сравнить код с заданием не удалось: модель не ответила. Прочитайте его особенно внимательно.'
    },
    en: {
        wants: 'wants to start a run on your Kaggle.', untitled: 'Untitled', on: 'Runs on', cpu: 'processor', gpu: 'graphics card (GPU)', tpu: 'TPU accelerator',
        stop: 'Stops after', min: 'min', data: 'Datasets', none: 'none', net: 'Internet', yes: 'yes', no: 'no', code: 'Code', lines: 'lines',
        left: (left: string, total: string) => `Left this week: ${left} of ${total} h.`, off: 'Kaggle is not connected. Deny this, connect it with the “Kaggle” button on the board, and ask the bot again.',
        after: 'The code is kept on Kaggle as a private notebook. The bot reads the result when asked, and everyone in the channel sees its answer. Only the Kaggle page can stop it earlier.',
        ask: 'This allows one run.', broken: 'The request arrived damaged. Deny it.',
        faults: 'The check found faults in the code. Better to deny this and ask the bot to correct them:',
        clean: 'The check compared the code with the task and the plan and found no faults. A model did it, and it can be wrong.',
        unchecked: 'The code could not be compared with the task: the model did not answer. Read it with extra care.'
    },
    kk: {
        wants: 'сіздің Kaggle аккаунтыңызда есептеу іске қосқысы келеді.', untitled: 'Атаусыз', on: 'Неде', cpu: 'процессор', gpu: 'бейнекарта (GPU)', tpu: 'TPU үдеткіші',
        stop: 'Тоқтайтын уақыты', min: 'мин', data: 'Деректер жинақтары', none: 'жоқ', net: 'Интернет', yes: 'бар', no: 'жоқ', code: 'Код', lines: 'жол',
        left: (left: string, total: string) => `Осы аптада қалғаны: ${total} сағаттан ${left}.`, off: 'Kaggle қосылмаған. Сұрауды қабылдамай, оны тақтадағы «Kaggle» түймесімен қосыңыз да, боттан қайта сұраңыз.',
        after: 'Код Kaggle-да жабық блокнот ретінде сақталады. Бот нәтижені сұрағанда оқиды, ал жауабын арнадағылардың бәрі көреді. Ертерек тек Kaggle бетінде тоқтатуға болады.',
        ask: 'Бұл бір ғана іске қосуға рұқсат.', broken: 'Сұрау бүлініп келді. Оны қабылдамаңыз.',
        faults: 'Тексеру кодтан кемшіліктер тапты. Сұраудан бас тартып, боттан оларды түзетуді сұраған дұрыс:',
        clean: 'Тексеру кодты тапсырмамен және жоспармен салыстырып, кемшілік таппады. Оны модель жасады, ол қателесуі мүмкін.',
        unchecked: 'Кодты тапсырмамен салыстыру мүмкін болмады: модель жауап бермеді. Оны ерекше мұқият оқыңыз.'
    }
};

const hours = (n: number) => String(Math.round(n * 10) / 10);

const KaggleRequest: React.FC<{ bot: string, args: Record<string, any>, check?: CodeCheck, language?: string }> = ({ bot, args, check, language }) => {
    const t = TEXT[language as keyof typeof TEXT] || TEXT.ru;
    const [status, setStatus] = useState<KaggleStatus | null>(null);
    useEffect(() => {
        let here = true;
        kaggleStatus().then(s => { if (here) setStatus(s); }).catch(() => { /* the hours are a courtesy */ });
        return () => { here = false; };
    }, []);

    const run = askedRun(args);
    if (typeof run === 'string') return <p role="alert" className="text-sm text-rose-300 mb-4">{t.broken}</p>;
    const quota = run.machine === 'cpu' ? undefined : status?.[run.machine];
    const facts: Array<[string, string]> = [
        [t.on, t[run.machine]], [t.stop, `${run.minutes} ${t.min}`], [t.data, run.datasets.join(', ') || t.none], [t.net, run.internet ? t.yes : t.no]
    ];
    return (
        <div className="space-y-3 mb-4 text-xs text-slate-300">
            <p className="text-sm"><b className="text-indigo-300">{bot}</b> {t.wants} {t.ask}</p>
            {status && !status.connected && <p role="alert" className="text-amber-200">{t.off}</p>}
            {check && check.problems.length > 0 && <div role="alert" className="text-amber-200 px-3 py-2 rounded-lg bg-amber-950/30 border border-amber-500/30 space-y-1">
                <p>{t.faults}</p>
                <ul className="list-disc pl-4 space-y-1">{check.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}</ul>
            </div>}
            {check && !check.reviewed && <p role="alert" className="text-amber-200">{t.unchecked}</p>}
            {check && check.reviewed && !check.problems.length && <p className="text-emerald-300">{t.clean}</p>}
            <p className="text-sm font-bold text-white break-words">{run.title || t.untitled}</p>
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1">
                {facts.map(([name, value]) => <React.Fragment key={name}><dt className="text-slate-400">{name}</dt><dd className="break-words min-w-0">{value}</dd></React.Fragment>)}
            </dl>
            {quota && <p>{t.left(hours(Math.max(0, quota.total - quota.used)), hours(quota.total))}</p>}
            <div>
                <p className="text-slate-400 mb-1">{t.code}, {t.lines}: {run.code.split('\n').length}</p>
                <pre tabIndex={0} aria-label={t.code} className="bg-slate-950 border border-slate-800 rounded-lg p-3 max-h-[38dvh] overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{run.code}</pre>
            </div>
            <p className="text-slate-400 leading-relaxed">{t.after}</p>
        </div>
    );
};

export default KaggleRequest;
