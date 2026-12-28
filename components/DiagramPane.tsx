import React, { useEffect, useRef, useState } from 'react';
import { MAX_DIAGRAM, fenced, isMermaid } from '../services/diagramCore';
import { DiagramImage, useDiagram } from './Diagram';

/** Writing a diagram as text and seeing it at once. */

const TEXT = {
    en: {
        field: 'Diagram as text', how: 'One line for each arrow: Step -> Next step: caption. A question mark at the end of a step makes it a decision.', arrow: 'arrow', caption: 'caption', question: 'decision', sideways: 'From left to right',
        ready: 'Ready-made', back: 'Bring back my text', preview: 'How it will look', empty: 'Choose a ready-made diagram or start typing.', loading: 'Drawing…', insert: 'Insert', cancel: 'Cancel', long: 'The diagram does not fit in this field.',
        mermaid: 'This is Mermaid notation: change the words and dates, keep the signs.',
        names: { steps: 'Steps', papers: 'Paper selection', study: 'Study design', talk: 'Who does what', plan: 'Plan by dates', map: 'Concept map' },
        samples: {
            steps: 'Start -> Collect data\nCollect data -> Enough data?\nEnough data? -> Analyse: yes\nEnough data? -> Collect data: no\nAnalyse -> Report',
            papers: 'Found in databases (n = 120) -> Duplicates removed (n = 100)\nDuplicates removed (n = 100) -> Titles and abstracts read (n = 100)\nTitles and abstracts read (n = 100) -> Excluded (n = 70)\nTitles and abstracts read (n = 100) -> Full texts read (n = 30)\nFull texts read (n = 30) -> Excluded, with reasons (n = 18)\nFull texts read (n = 30) -> Included in the review (n = 12)',
            study: 'Participants (n = 60) -> Randomisation\nRandomisation -> Group A, treatment (n = 30)\nRandomisation -> Group B, control (n = 30)\nGroup A, treatment (n = 30) -> Measurement after 8 weeks\nGroup B, control (n = 30) -> Measurement after 8 weeks\nMeasurement after 8 weeks -> Comparison of groups',
            talk: 'sequenceDiagram\n    participant A as Author\n    participant R as Reviewer\n    A->>R: Sends the draft\n    R-->>A: Returns comments\n    A->>R: Sends the corrected version',
            plan: 'gantt\n    dateFormat YYYY-MM-DD\n    axisFormat %d.%m\n    todayMarker off\n    section Preparation\n    Literature review :a, 2027-01-11, 21d\n    Protocol :b, after a, 14d\n    section Work\n    Data collection :c, after b, 42d\n    Analysis :d, after c, 21d',
            map: 'mindmap\n  root((Topic))\n    Question\n      Hypothesis\n    Method\n      Sample\n      Measurements\n    Result'
        }
    },
    ru: {
        field: 'Схема текстом', how: 'Одна строка — одна стрелка: Шаг -> Следующий шаг: подпись. Знак вопроса в конце шага превращает его в развилку.', arrow: 'стрелка', caption: 'подпись', question: 'развилка', sideways: 'Слева направо',
        ready: 'Готовые', back: 'Вернуть мой текст', preview: 'Как будет выглядеть', empty: 'Выберите готовую схему или начните писать.', loading: 'Рисую…', insert: 'Вставить', cancel: 'Отмена', long: 'Схема не помещается в это поле.',
        mermaid: 'Это запись Mermaid: меняйте слова и даты, а знаки оставьте.',
        names: { steps: 'Шаги', papers: 'Отбор статей', study: 'Ход исследования', talk: 'Кто что делает', plan: 'План по датам', map: 'Карта понятий' },
        samples: {
            steps: 'Начало -> Собрать данные\nСобрать данные -> Данных хватает?\nДанных хватает? -> Проанализировать: да\nДанных хватает? -> Собрать данные: нет\nПроанализировать -> Отчёт',
            papers: 'Найдено в базах (n = 120) -> Без повторов (n = 100)\nБез повторов (n = 100) -> Прочитаны названия и аннотации (n = 100)\nПрочитаны названия и аннотации (n = 100) -> Исключено (n = 70)\nПрочитаны названия и аннотации (n = 100) -> Прочитаны полные тексты (n = 30)\nПрочитаны полные тексты (n = 30) -> Исключено с указанием причин (n = 18)\nПрочитаны полные тексты (n = 30) -> Включено в обзор (n = 12)',
            study: 'Участники (n = 60) -> Случайное распределение\nСлучайное распределение -> Группа А, лечение (n = 30)\nСлучайное распределение -> Группа Б, контроль (n = 30)\nГруппа А, лечение (n = 30) -> Измерение через 8 недель\nГруппа Б, контроль (n = 30) -> Измерение через 8 недель\nИзмерение через 8 недель -> Сравнение групп',
            talk: 'sequenceDiagram\n    participant A as Автор\n    participant R as Рецензент\n    A->>R: Отправляет черновик\n    R-->>A: Возвращает замечания\n    A->>R: Отправляет исправленный текст',
            plan: 'gantt\n    dateFormat YYYY-MM-DD\n    axisFormat %d.%m\n    todayMarker off\n    section Подготовка\n    Обзор литературы :a, 2027-01-11, 21d\n    Протокол :b, after a, 14d\n    section Работа\n    Сбор данных :c, after b, 42d\n    Анализ :d, after c, 21d',
            map: 'mindmap\n  root((Тема))\n    Вопрос\n      Гипотеза\n    Метод\n      Выборка\n      Измерения\n    Результат'
        }
    },
    kk: {
        field: 'Мәтін түріндегі сызба', how: 'Бір жол — бір көрсеткі: Қадам -> Келесі қадам: жазу. Қадамның соңындағы сұрақ белгісі оны тармаққа айналдырады.', arrow: 'көрсеткі', caption: 'жазу', question: 'тармақ', sideways: 'Солдан оңға',
        ready: 'Дайын үлгілер', back: 'Менің мәтінімді қайтару', preview: 'Қалай көрінеді', empty: 'Дайын сызбаны таңдаңыз немесе жаза бастаңыз.', loading: 'Салынып жатыр…', insert: 'Қою', cancel: 'Бас тарту', long: 'Сызба бұл өріске сыймайды.',
        mermaid: 'Бұл — Mermaid жазбасы: сөздер мен күндерді өзгертіңіз, таңбаларды қалдырыңыз.',
        names: { steps: 'Қадамдар', papers: 'Мақала іріктеу', study: 'Зерттеу барысы', talk: 'Кім не істейді', plan: 'Күндер бойынша жоспар', map: 'Ұғымдар картасы' },
        samples: {
            steps: 'Басы -> Дерек жинау\nДерек жинау -> Дерек жеткілікті ме?\nДерек жеткілікті ме? -> Талдау: иә\nДерек жеткілікті ме? -> Дерек жинау: жоқ\nТалдау -> Есеп',
            papers: 'Дерекқорлардан табылды (n = 120) -> Қайталанбайтыны (n = 100)\nҚайталанбайтыны (n = 100) -> Атауы мен аңдатпасы оқылды (n = 100)\nАтауы мен аңдатпасы оқылды (n = 100) -> Алынып тасталды (n = 70)\nАтауы мен аңдатпасы оқылды (n = 100) -> Толық мәтіні оқылды (n = 30)\nТолық мәтіні оқылды (n = 30) -> Себебі көрсетіліп алынып тасталды (n = 18)\nТолық мәтіні оқылды (n = 30) -> Шолуға енгізілді (n = 12)',
            study: 'Қатысушылар (n = 60) -> Кездейсоқ бөлу\nКездейсоқ бөлу -> А тобы, емдеу (n = 30)\nКездейсоқ бөлу -> Б тобы, бақылау (n = 30)\nА тобы, емдеу (n = 30) -> 8 аптадан кейінгі өлшеу\nБ тобы, бақылау (n = 30) -> 8 аптадан кейінгі өлшеу\n8 аптадан кейінгі өлшеу -> Топтарды салыстыру',
            talk: 'sequenceDiagram\n    participant A as Автор\n    participant R as Рецензент\n    A->>R: Алғашқы нұсқаны жібереді\n    R-->>A: Ескертулерін қайтарады\n    A->>R: Түзетілген мәтінді жібереді',
            plan: 'gantt\n    dateFormat YYYY-MM-DD\n    axisFormat %d.%m\n    todayMarker off\n    section Дайындық\n    Әдебиетке шолу :a, 2027-01-11, 21d\n    Хаттама :b, after a, 14d\n    section Жұмыс\n    Дерек жинау :c, after b, 42d\n    Талдау :d, after c, 21d',
            map: 'mindmap\n  root((Тақырып))\n    Сұрақ\n      Болжам\n    Әдіс\n      Іріктеме\n      Өлшеулер\n    Нәтиже'
        }
    }
};
export const DIAGRAM_SAMPLES = Object.values(TEXT).map(t => t.samples);
const ORDER = ['steps', 'papers', 'study', 'talk', 'plan', 'map'] as const;
const SIDEWAYS = /^\s*(?:->|→)[^\S\n]*(?:\n|$)/;

interface Props {
    value: string;
    start: number;
    end: number;
    /** The text of a diagram being taken up again. */
    initial: string;
    active: boolean;
    maxLength?: number;
    language?: string;
    onInsert: (value: string, caret: number) => void;
    onClose: () => void;
}

const chip = 'min-w-[2.5rem] px-2 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800';

const DiagramPane: React.FC<Props> = ({ value, start, end, initial, active, maxLength, language, onInsert, onClose }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const [text, setText] = useState(initial);
    /** What a ready-made diagram took the place of. */
    const [mine, setMine] = useState('');
    const area = useRef<HTMLTextAreaElement>(null);
    const caret = useRef<number | null>(null);
    useEffect(() => { if (active) area.current?.focus(); }, [active]);
    useEffect(() => {
        if (caret.current === null) return;
        area.current?.focus();
        area.current?.setSelectionRange(caret.current, caret.current);
        caret.current = null;
    }, [text]);

    const clean = text.trim(), written = isMermaid(text);
    const [head, tail] = [value.slice(0, start), value.slice(end)];
    const before = !head || head.endsWith('\n') ? '' : '\n', after = tail && !tail.startsWith('\n') ? '\n' : '';
    const done = head + before + fenced(text);
    const next = done + after + tail;
    const long = Boolean(maxLength && next.length > maxLength);

    const put = (sign: string) => {
        const from = area.current?.selectionStart ?? text.length, to = area.current?.selectionEnd ?? from;
        caret.current = from + sign.length;
        setText(text.slice(0, from) + sign + text.slice(to));
    };
    const choose = (name: typeof ORDER[number]) => {
        if (clean && !Object.values(t.samples).includes(text)) setMine(text);
        setText(t.samples[name]);
    };
    return (
        <div className="space-y-3">
            <div role="group" aria-label={t.ready} className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500">{t.ready}:</span>
                {ORDER.map(name => <button type="button" key={name} onClick={() => choose(name)} className={chip}>{t.names[name]}</button>)}
                {mine && <button type="button" onClick={() => { setText(mine); setMine(''); }} className="text-indigo-300 hover:underline px-1">{t.back}</button>}
            </div>
            <p id="diagram-how" className="text-xs text-slate-400">{written ? t.mermaid : t.how}</p>
            {!written && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button type="button" onClick={() => put(' -> ')} className={chip}>→ {t.arrow}</button>
                    <button type="button" onClick={() => put(': ')} className={chip}>: {t.caption}</button>
                    <button type="button" onClick={() => put('?')} className={chip}>? {t.question}</button>
                    <label className="flex items-center gap-2 px-1"><input type="checkbox" checked={SIDEWAYS.test(text)}
                        onChange={e => setText(e.target.checked ? `→\n${text}` : text.replace(SIDEWAYS, ''))} />{t.sideways}</label>
                </div>
            )}
            <label className="block text-xs">{t.field}
                <textarea ref={area} value={text} onChange={e => setText(e.target.value)} maxLength={MAX_DIAGRAM} rows={6} spellCheck={false} aria-describedby="diagram-how"
                    className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm font-mono text-slate-200" />
            </label>
            <div className="border border-slate-700 rounded-lg p-3">
                <p className="text-xs text-slate-500 mb-1">{t.preview}</p>
                {clean ? <Preview text={text} loading={t.loading} note={long ? t.long : ''}>{ready => (
                    <Buttons ready={ready && !long} insert={() => onInsert(next, done.length)} close={onClose} t={t} />
                )}</Preview> : <><p className="text-xs text-slate-500">{t.empty}</p><Buttons ready={false} insert={() => { /* Nothing yet. */ }} close={onClose} t={t} /></>}
            </div>
        </div>
    );
};

const Buttons: React.FC<{ ready: boolean, insert: () => void, close: () => void, t: { insert: string, cancel: string } }> = ({ ready, insert, close, t }) => (
    <div className="sticky -bottom-4 flex gap-2 pt-3 pb-1 bg-slate-900">
        <button type="button" onClick={insert} disabled={!ready} className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40">{t.insert}</button>
        <button type="button" onClick={close} className="px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800">{t.cancel}</button>
    </div>
);

const Preview: React.FC<{ text: string, loading: string, note: string, children: (ready: boolean) => React.ReactNode }> = ({ text, loading, note, children }) => {
    const { picture, problem, of } = useDiagram(text, '', 300);
    // While a line is being typed the last drawing stays, only paler.
    const last = useRef(picture);
    useEffect(() => { if (picture) last.current = picture; }, [picture]);
    const shown = picture ?? last.current;
    return (
        <>
            {shown ? <div className={`rounded-lg bg-white p-2 overflow-auto max-h-[40dvh] ${picture ? '' : 'opacity-40'}`}><DiagramImage picture={shown} alt="" /></div>
                : !problem && <p className="text-xs text-slate-500">{loading}</p>}
            <p role="status" className="text-xs text-amber-300 break-words">{problem ?? note}</p>
            {children(Boolean(picture) && of === text)}
        </>
    );
};

export default DiagramPane;
