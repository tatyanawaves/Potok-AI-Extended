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
        unchecked: 'Сравнить код с заданием не удалось: модели не ответили. Прочитайте его особенно внимательно.',
        passed: 'Пробный прогон в песочнице без интернета дошёл до конца без ошибок. Верность чисел он не доказывает.',
        unfinished: 'Пробный прогон не успел закончиться за отведённое время. Ошибок до этого не было.',
        untried: 'Пробного прогона не было: код может остановиться с ошибкой.',
        nobudget: 'Пробного прогона не было: у этого ответа не осталось запросов к серверу. Код может остановиться с ошибкой.',
        onkaggle: 'Пробного прогона не было: расчёт на видеокарте, TPU или с наборами данных Kaggle можно проверить только на Kaggle.',
        unasked: 'Пробного прогона не было: код этого бота не запускается без вашего разрешения.',
        down: 'Сервис не смог открыть данные из своей сети:', stops: 'На Kaggle сеть другая, там они могут открыться. Но на настоящих строках код не проверен и может остановиться на их чтении.',
        why: 'Причина',
        nokey: 'Пробного прогона не было: для него нужен ваш ключ E2B (Настройки → «Песочницы кода»). Код может остановиться с ошибкой.',
        wait: 'На ответ есть 4 минуты. Потом ничего не запустится, и бота можно будет попросить ещё раз.'
    },
    en: {
        wants: 'wants to start a run on your Kaggle.', untitled: 'Untitled', on: 'Runs on', cpu: 'processor', gpu: 'graphics card (GPU)', tpu: 'TPU accelerator',
        stop: 'Stops after', min: 'min', data: 'Datasets', none: 'none', net: 'Internet', yes: 'yes', no: 'no', code: 'Code', lines: 'lines',
        left: (left: string, total: string) => `Left this week: ${left} of ${total} h.`, off: 'Kaggle is not connected. Deny this, connect it with the “Kaggle” button on the board, and ask the bot again.',
        after: 'The code is kept on Kaggle as a private notebook. The bot reads the result when asked, and everyone in the channel sees its answer. Only the Kaggle page can stop it earlier.',
        ask: 'This allows one run.', broken: 'The request arrived damaged. Deny it.',
        faults: 'The check found faults in the code. Better to deny this and ask the bot to correct them:',
        clean: 'The check compared the code with the task and the plan and found no faults. A model did it, and it can be wrong.',
        unchecked: 'The code could not be compared with the task: the models did not answer. Read it with extra care.',
        passed: 'A trial run in a sandbox without internet reached the end with no errors. It does not prove the numbers right.',
        unfinished: 'A trial run did not finish in the time it had. There were no errors until then.',
        untried: 'There was no trial run: the code may stop with an error.',
        nobudget: 'There was no trial run: this reply had no server requests left for it. The code may stop with an error.',
        onkaggle: 'There was no trial run: work on a graphics card, a TPU or Kaggle datasets can only be tried on Kaggle.',
        unasked: 'There was no trial run: this bot’s code does not run without your permission.',
        down: 'The service could not open the data from its own network:', stops: 'Kaggle has another network, and they may open there. But the code was not checked on the real lines and may stop at reading them.',
        why: 'Reason',
        nokey: 'There was no trial run: it needs your E2B key (Settings → “Code sandboxes”). The code may stop with an error.',
        wait: 'You have 4 minutes to answer. After that nothing starts, and you can ask the bot again.'
    },
    kk: {
        wants: 'сіздің Kaggle аккаунтыңызда есептеу іске қосқысы келеді.', untitled: 'Атаусыз', on: 'Неде', cpu: 'процессор', gpu: 'бейнекарта (GPU)', tpu: 'TPU үдеткіші',
        stop: 'Тоқтайтын уақыты', min: 'мин', data: 'Деректер жинақтары', none: 'жоқ', net: 'Интернет', yes: 'бар', no: 'жоқ', code: 'Код', lines: 'жол',
        left: (left: string, total: string) => `Осы аптада қалғаны: ${total} сағаттан ${left}.`, off: 'Kaggle қосылмаған. Сұрауды қабылдамай, оны тақтадағы «Kaggle» түймесімен қосыңыз да, боттан қайта сұраңыз.',
        after: 'Код Kaggle-да жабық блокнот ретінде сақталады. Бот нәтижені сұрағанда оқиды, ал жауабын арнадағылардың бәрі көреді. Ертерек тек Kaggle бетінде тоқтатуға болады.',
        ask: 'Бұл бір ғана іске қосуға рұқсат.', broken: 'Сұрау бүлініп келді. Оны қабылдамаңыз.',
        faults: 'Тексеру кодтан кемшіліктер тапты. Сұраудан бас тартып, боттан оларды түзетуді сұраған дұрыс:',
        clean: 'Тексеру кодты тапсырмамен және жоспармен салыстырып, кемшілік таппады. Оны модель жасады, ол қателесуі мүмкін.',
        unchecked: 'Кодты тапсырмамен салыстыру мүмкін болмады: модельдер жауап бермеді. Оны ерекше мұқият оқыңыз.',
        passed: 'Интернетсіз құмсалғыштағы сынақ іске қосу қатесіз аяқталды. Ол сандардың дұрыстығын дәлелдемейді.',
        unfinished: 'Сынақ іске қосу берілген уақытта аяқталмады. Оған дейін қате болған жоқ.',
        untried: 'Сынақ іске қосу болған жоқ: код қатемен тоқтауы мүмкін.',
        nobudget: 'Сынақ іске қосу болған жоқ: бұл жауапта серверге сұраулар қалмады. Код қатемен тоқтауы мүмкін.',
        onkaggle: 'Сынақ іске қосу болған жоқ: бейнекартадағы, TPU-дағы немесе Kaggle деректер жинақтары бар есептеуді тек Kaggle-да тексеруге болады.',
        unasked: 'Сынақ іске қосу болған жоқ: бұл боттың коды сіздің рұқсатыңызсыз іске қосылмайды.',
        down: 'Сервис деректерді өз желісінен аша алмады:', stops: 'Kaggle желісі басқа, онда олар ашылуы мүмкін. Бірақ код нақты жолдармен тексерілмеді және оларды оқу кезінде тоқтауы мүмкін.',
        why: 'Себебі',
        nokey: 'Сынақ іске қосу болған жоқ: оған сіздің E2B кілтіңіз керек (Баптаулар → «Код құмсалғыштары»). Код қатемен тоқтауы мүмкін.',
        wait: 'Жауап беруге 4 минут бар. Одан кейін ештеңе іске қосылмайды, боттан қайта сұрауға болады.'
    }
};

const hours = (n: number) => String(Math.round(n * 10) / 10);

const KaggleRequest: React.FC<{ bot: string, args: Record<string, any>, check?: CodeCheck, language?: string, timed?: boolean }> = ({ bot, args, check, language, timed }) => {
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
            {timed && <p>{t.wait}</p>}
            {status && !status.connected && <p role="alert" className="text-amber-200">{t.off}</p>}
            {check?.down && check.down.length > 0 && <div role="alert" className="text-amber-200 px-3 py-2 rounded-lg bg-amber-950/30 border border-amber-500/30 space-y-1">
                <p>{t.down}</p>
                <ul className="list-disc pl-4 space-y-1">{check.down.map(url => <li key={url} className="break-all">{url}</li>)}</ul>
                <p>{t.stops}</p>
            </div>}
            {check && check.problems.length > 0 && <div role="alert" className="text-amber-200 px-3 py-2 rounded-lg bg-amber-950/30 border border-amber-500/30 space-y-1">
                <p>{t.faults}</p>
                <ul className="list-disc pl-4 space-y-1">{check.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}</ul>
            </div>}
            {check && !check.reviewed && <p role="alert" className="text-amber-200">{t.unchecked}</p>}
            {check && check.trial !== 'failed' && (check.trial === 'passed'
                ? <p className="text-emerald-300">{t.passed}</p>
                : <p role="alert" className="text-amber-200">{check.trial && check.trial !== 'unavailable' ? t[check.trial] : t.untried}</p>)}
            {check?.why && <p className="text-slate-400 break-words">{t.why}: {check.why}</p>}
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
