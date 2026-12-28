import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Guide, guideById, guidesFor } from '../services/guides';

/**
 * Learning mode: a help centre (the mortarboard icon in the header) with a guide per feature,
 * and — while "show hints" is on — a "?" next to each feature that opens its
 * guide. The guides themselves are data, in services/guides.
 */

interface LearningApi {
    hintsOn: boolean;
    setHintsOn: (on: boolean) => void;
    openGuide: (id: string) => void;
    openCenter: () => void;
}

const HINTS_KEY = 'potok_learning_hints';
/** The first visit's lessons: where each leads, and its words by language. */
const TOUR = ['/feed', '/messages', '/boards', '/profile'];
const TOUR_TEXT = {
    ru: {
        label: 'Первые шаги в Neon', step: (n: number, all: number) => `Урок ${n} из ${all}`, open: 'Открыть раздел', skip: 'Пропустить', next: 'Далее', done: 'Готово',
        lessons: [
            { title: 'Лента', text: 'Откройте ленту, чтобы читать публикации, отвечать и делиться своим постом.' },
            { title: 'Личные сообщения', text: 'Откройте «Сообщения», нажмите «+» и найдите человека по имени.' },
            { title: 'Доски', text: 'Создайте доску для проекта, откройте #general и отправьте первое сообщение.' },
            { title: 'Функции Neon Pro', text: 'Новым аккаунтам Pro открыт на 7 дней. В настройках можно подключить личную модель. В комментарии вызовите её через *запрос, а на доске обратитесь к боту через @Имя. Генерация постов, нейронная карта и совещания входят в Pro.' }
        ]
    },
    en: {
        label: 'First steps in Neon', step: (n: number, all: number) => `Lesson ${n} of ${all}`, open: 'Open this section', skip: 'Skip', next: 'Next', done: 'Done',
        lessons: [
            { title: 'Feed', text: 'Open the feed to read posts, reply and share a post of your own.' },
            { title: 'Direct messages', text: 'Open “Messages”, press “+” and find a person by name.' },
            { title: 'Boards', text: 'Create a board for your project, open #general and send the first message.' },
            { title: 'Neon Pro features', text: 'New accounts have Pro for 7 days. You can connect your own model in Settings. Call it in a comment with *request, and on a board address a bot with @Name. Post generation, the neural map and meetings are part of Pro.' }
        ]
    },
    kk: {
        label: 'Neon-дағы алғашқы қадамдар', step: (n: number, all: number) => `${n}-сабақ, барлығы ${all}`, open: 'Бөлімді ашу', skip: 'Өткізіп жіберу', next: 'Әрі қарай', done: 'Дайын',
        lessons: [
            { title: 'Лента', text: 'Посттарды оқу, жауап беру және өз постыңызбен бөлісу үшін лентаны ашыңыз.' },
            { title: 'Жеке хабарламалар', text: 'Жеке хабарламаларды ашып, «+» белгісін басыңыз және адамды аты бойынша табыңыз.' },
            { title: 'Тақталар', text: 'Жобаңызға тақта құрып, #general арнасын ашыңыз және алғашқы хабарламаны жіберіңіз.' },
            { title: 'Neon Pro мүмкіндіктері', text: 'Жаңа аккаунттарға Pro 7 күнге ашық. Параметрлерде өз моделіңізді қосуға болады. Пікірде оны *сұрау арқылы шақырыңыз, ал тақтада ботқа @Аты арқылы жүгініңіз. Пост жасау, нейрожелі картасы және кеңестер Pro құрамына кіреді.' }
        ]
    }
};

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

const LearningContext = createContext<LearningApi>({
    hintsOn: false, setHintsOn: () => { }, openGuide: () => { }, openCenter: () => { }
});

/** The centre's own labels, in the language picked in Settings. */
const UI = {
    ru: { title: 'Обучение', showHints: 'Показывать подсказки «?» рядом с функциями', close: 'Закрыть', all: 'Все разделы', links: 'Где взять / подключить', hintTitle: 'Как это работает и где взять ключ' },
    en: { title: 'Learn', showHints: 'Show "?" hints next to features', close: 'Close', all: 'All topics', links: 'Where to get / connect', hintTitle: 'How it works and where to get a key' },
    kk: { title: 'Оқыту', showHints: 'Функциялардың жанында «?» кеңестерін көрсету', close: 'Жабу', all: 'Барлық бөлімдер', links: 'Қайдан алуға / қосуға болады', hintTitle: 'Бұл қалай жұмыс істейді және кілтті қайдан алуға болады' }
};
const language = () => {
    try { return JSON.parse(localStorage.getItem('ai_settings') || '{}').language || 'ru'; } catch { return 'ru'; }
};
const tourText = () => (TOUR_TEXT as Record<string, typeof TOUR_TEXT.ru>)[language()] || TOUR_TEXT.ru;
const ui = () => (UI as Record<string, typeof UI.ru>)[language()] || UI.ru;

export const useLearning = () => useContext(LearningContext);

export const LearningProvider: React.FC<{ children: React.ReactNode; tourUid?: string | null; onTourSection?: (path: string) => void }> = ({ children, tourUid, onTourSection }) => {
    // On for newcomers: the hints are most useful before anything is familiar.
    const [hintsOn, setHints] = useState(() => read(HINTS_KEY) !== '0');
    const [view, setView] = useState<{ kind: 'guide', id: string } | { kind: 'center' } | null>(null);

    const setHintsOn = useCallback((on: boolean) => { setHints(on); write(HINTS_KEY, on ? '1' : '0'); }, []);
    const openGuide = useCallback((id: string) => setView({ kind: 'guide', id }), []);
    const openCenter = useCallback(() => setView({ kind: 'center' }), []);

    const [tour, setTour] = useState<{ uid: string; step: number } | null>(null);
    useEffect(() => {
        if (!tourUid) return;
        const key = `neon_intro_v1_${tourUid}`;
        if (read(key)) return;
        write(key, '1');
        setTour({ uid: tourUid, step: 0 });
    }, [tourUid]);
    const words = tourText();
    const lesson = tour && tour.uid === tourUid ? words.lessons[tour.step] : null;

    const guide = view?.kind === 'guide' ? guideById(view.id, language()) : undefined;

    return (
        <LearningContext.Provider value={{ hintsOn, setHintsOn, openGuide, openCenter }}>
            {children}
            {lesson && tour && (
                <aside aria-label={words.label} className="fixed z-[200] inset-x-3 bottom-3 sm:left-auto sm:right-5 sm:w-96 bg-slate-900 border border-cyan-500/40 rounded-xl shadow-2xl p-4 space-y-3">
                    <p className="text-xs text-cyan-300">{words.step(tour.step + 1, TOUR.length)}</p>
                    <h3 className="text-xl font-bold text-white pr-6">{lesson.title}</h3>
                    <p className="text-sm text-slate-200">{lesson.text}</p>
                    <button type="button" className="text-sm text-cyan-300 underline"
                        onClick={() => onTourSection?.(TOUR[tour.step])}>{words.open}</button>
                    <div className="flex justify-between gap-2">
                        <button type="button" onClick={() => setTour(null)} className="text-sm text-slate-300">{words.skip}</button>
                        <button type="button" className="rounded-lg bg-cyan-700 px-4 py-2 text-white"
                            onClick={() => setTour(tour.step + 1 === TOUR.length ? null : { ...tour, step: tour.step + 1 })}>
                            {tour.step + 1 === TOUR.length ? words.done : words.next}
                        </button>
                    </div>
                </aside>
            )}
            {view?.kind === 'center' && (
                <Modal onClose={() => setView(null)}>
                    <h3 className="text-lg font-bold font-display text-white">{ui().title}</h3>
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input type="checkbox" checked={hintsOn} onChange={(e) => setHintsOn(e.target.checked)} className="accent-cyan-500" />
                        {ui().showHints}
                    </label>
                    <div className="grid grid-cols-1 gap-1.5">
                        {guidesFor(language()).map(g => (
                            <button key={g.id} onClick={() => openGuide(g.id)}
                                className="text-left px-3 py-2 rounded-lg border border-slate-800 hover:border-cyan-500/40 hover:bg-slate-800/50">
                                <span className="text-sm text-slate-200 block">{g.title}</span>
                                <span className="text-[11px] text-slate-500 block">{g.summary}</span>
                            </button>
                        ))}
                    </div>
                </Modal>
            )}
            {guide && <GuideView guide={guide} onBack={() => setView({ kind: 'center' })} onClose={() => setView(null)} />}
        </LearningContext.Provider>
    );
};

const Modal: React.FC<{ onClose: () => void, children: React.ReactNode }> = ({ onClose, children }) => {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
            <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
                className="relative bg-slate-900 border border-cyan-500/30 rounded-2xl shadow-2xl max-w-md w-full p-5 max-h-[88vh] overflow-y-auto space-y-3">
                <button onClick={onClose} className="absolute top-4 right-4 text-slate-500 hover:text-white" aria-label={ui().close}>✕</button>
                {children}
            </div>
        </div>
    );
};

const GuideView: React.FC<{ guide: Guide, onBack: () => void, onClose: () => void }> = ({ guide, onBack, onClose }) => (
    <Modal onClose={onClose}>
        <button onClick={onBack} className="text-[10px] font-mono uppercase tracking-wider text-cyan-400 hover:text-cyan-300">← {ui().all}</button>
        <h3 className="text-lg font-bold font-display text-white pr-6">{guide.title}</h3>
        <p className="text-xs text-slate-400 leading-relaxed">{guide.summary}</p>
        <ol className="space-y-2">
            {guide.steps.map((step, i) => (
                <li key={i} className="flex gap-2 text-[13px] text-slate-200 leading-relaxed">
                    <span className="shrink-0 w-5 h-5 rounded-full bg-cyan-950 border border-cyan-500/40 text-cyan-300 text-[10px] flex items-center justify-center">{i + 1}</span>
                    <span className="break-words min-w-0">{step}</span>
                </li>
            ))}
        </ol>
        {guide.links?.length ? (
            <div className="space-y-1">
                <div className="text-[9px] font-mono uppercase tracking-widest text-slate-500">{ui().links}</div>
                {guide.links.map(link => (
                    <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer"
                        className="block text-[12px] text-cyan-300 hover:text-cyan-200 underline decoration-cyan-500/40 break-words">
                        ↗ {link.label}
                    </a>
                ))}
            </div>
        ) : null}
        {guide.notes?.map((note, i) => (
            <p key={i} className="text-[11px] text-amber-200/80 leading-relaxed border-l-2 border-amber-500/40 pl-2">{note}</p>
        ))}
    </Modal>
);

/**
 * The "?" beside a feature. Shown while hints are on, or always when `always`
 * is set — used next to key fields, where "where do I get this" is the first
 * question anyone has.
 */
export const Hint: React.FC<{ id: string, always?: boolean, className?: string }> = ({ id, always, className = '' }) => {
    const { hintsOn, openGuide } = useLearning();
    if (!hintsOn && !always) return null;
    return (
        <button type="button" onClick={(e) => { e.stopPropagation(); e.preventDefault(); openGuide(id); }}
            title={ui().hintTitle}
            aria-label={`${ui().title}: ${guideById(id, language())?.title || id}`}
            className={`inline-flex items-center justify-center w-4 h-4 rounded-full border border-cyan-500/50 text-cyan-300 text-[9px] font-bold leading-none hover:bg-cyan-900/40 align-middle shrink-0 ${className}`}>
            ?
        </button>
    );
};
