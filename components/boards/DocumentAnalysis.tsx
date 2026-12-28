import { Hint } from '../Learning';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AISettings } from '../../types';
import { KnowledgeDoc } from '../../services/knowledgeCore';
import { DocumentAnalysis as Analysis, FINDING_KINDS, FindingKind, requestsFor } from '../../services/documentAnalysisCore';
import { analyzeDocument, deleteAnalysis, getPassage, subscribeToAnalysis } from '../../services/documentAnalysis';
import { baseUrlOf, modelOf } from '../../services/llm';
import { auth } from '../../services/firebase';

/** The analysis of one knowledge base document: read by the board only, never posted to the feed. */

const TEXT = {
    en: {
        heading: 'Private analysis', members: 'Only members of this board can see the result. Nothing is posted to the feed.',
        sends: (host: string, model: string) => `The full text goes to your AI provider: ${host}, model ${model}. Providers may keep requests, and free models often do. Check their terms before sending an unpublished manuscript.`,
        cost: (n: number) => `Requests on your key: ${n} or more if an answer has to be repeated.`,
        agree: 'I may send this document to this provider', start: 'Analyse', again: 'Analyse again', stop: 'Stop', close: 'Close', remove: 'Delete analysis',
        progress: 'Reading', loading: 'Loading…', partial: (r: number, t: number) => `Read ${r} of ${t} passages: the model gave no usable answer for the rest.`,
        check: 'Made by AI. Quotes are matched with the text; open the § numbers to see them in context.', page: 'p.', unquoted: 'No exact quote found: check it yourself', gone: 'Passage not found', failed: 'The analysis did not work', none: 'No findings with a source in the text.',
        unreadable: 'The model did not answer in the required form. Try another model.', language: 'English',
        kinds: { claim: 'Claims', method: 'Methods', result: 'Results', limitation: 'Limitations', question: 'Open questions' }
    },
    ru: {
        heading: 'Закрытый разбор', members: 'Результат видят только участники этой доски. В ленту ничего не публикуется.',
        sends: (host: string, model: string) => `Весь текст уйдёт вашему ИИ-провайдеру: ${host}, модель ${model}. Провайдер может хранить запросы, у бесплатных моделей это частое условие. Проверьте его правила, прежде чем отправлять неопубликованную рукопись.`,
        cost: (n: number) => `Запросов с вашего ключа: ${n}, больше, если ответ придётся повторить.`,
        agree: 'Этот документ можно отправить этому провайдеру', start: 'Разобрать', again: 'Разобрать заново', stop: 'Остановить', close: 'Закрыть', remove: 'Удалить разбор',
        progress: 'Читаю', loading: 'Загружаю…', partial: (r: number, t: number) => `Прочитано фрагментов: ${r} из ${t}. По остальным модель не дала пригодного ответа.`,
        check: 'Сделано ИИ. Цитаты сверены с текстом, номера § показывают их в контексте.', page: 'с.', unquoted: 'Точной цитаты нет: проверьте вывод сами', gone: 'Фрагмент не найден', failed: 'Разбор не получился', none: 'Выводов с опорой на текст не нашлось.',
        unreadable: 'Модель ответила не в том виде. Попробуйте другую модель.', language: 'Russian',
        kinds: { claim: 'Утверждения', method: 'Методы', result: 'Результаты', limitation: 'Ограничения', question: 'Открытые вопросы' }
    },
    kk: {
        heading: 'Жабық талдау', members: 'Нәтижені тек осы тақтаның қатысушылары көреді. Лентада ештеңе жарияланбайды.',
        sends: (host: string, model: string) => `Бүкіл мәтін сіздің AI провайдеріңізге жіберіледі: ${host}, модель ${model}. Провайдер сұрауларды сақтауы мүмкін, тегін модельдерде бұл жиі кездеседі. Жарияланбаған қолжазбаны жібермес бұрын оның ережелерін тексеріңіз.`,
        cost: (n: number) => `Кілтіңізден жіберілетін сұраулар: ${n}, жауапты қайталау керек болса, көбірек.`,
        agree: 'Бұл құжатты осы провайдерге жіберуге болады', start: 'Талдау', again: 'Қайта талдау', stop: 'Тоқтату', close: 'Жабу', remove: 'Талдауды жою',
        progress: 'Оқып жатырмын', loading: 'Жүктелуде…', partial: (r: number, t: number) => `Оқылған үзінділер: ${t} ішінен ${r}. Қалғаны бойынша модель жарамды жауап бермеді.`,
        check: 'AI жасаған. Дәйексөздер мәтінмен салыстырылған, § нөмірлері оларды контексте көрсетеді.', page: 'б.', unquoted: 'Дәл дәйексөз табылмады: өзіңіз тексеріңіз', gone: 'Үзінді табылмады', failed: 'Талдау орындалмады', none: 'Мәтінге сүйенетін тұжырым табылмады.',
        unreadable: 'Модель керекті түрде жауап бермеді. Басқа модельді қолданып көріңіз.', language: 'Kazakh',
        kinds: { claim: 'Тұжырымдар', method: 'Әдістер', result: 'Нәтижелер', limitation: 'Шектеулер', question: 'Ашық сұрақтар' }
    }
};

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

interface Props {
    boardId: string;
    source: KnowledgeDoc;
    isOwner: boolean;
    pro: boolean;
    onProRequired: () => void;
    settings: AISettings;
    onClose: () => void;
}

const DocumentAnalysis: React.FC<Props> = ({ boardId, source, isOwner, pro, onProRequired, settings, onClose }) => {
    const t = TEXT[settings.language as keyof typeof TEXT] ?? TEXT.ru;
    const [analysis, setAnalysis] = useState<Analysis | null | undefined>(undefined);
    const [agreed, setAgreed] = useState(false);
    const [progress, setProgress] = useState<{ done: number, total: number } | null>(null);
    const [error, setError] = useState('');
    const [open, setOpen] = useState<{ at: string, index: number, page?: number, text: string } | null>(null);
    const running = useRef<AbortController | null>(null);

    useEffect(() => subscribeToAnalysis(boardId, source.id, setAnalysis, e => { setAnalysis(null); setError(e.message); }), [boardId, source.id]);
    // Closing the window stops the requests: they are paid from the member's key.
    useEffect(() => () => running.current?.abort(), []);

    const start = async () => {
        if (!pro) { onProRequired(); return; }
        const control = running.current = new AbortController();
        setError(''); setOpen(null); setProgress({ done: 0, total: requestsFor(source.chunks) });
        try {
            await analyzeDocument(boardId, source, settings, t.language, control.signal, (done, total) => setProgress({ done, total }));
            setAgreed(false);
        } catch (e) {
            const reason = e instanceof Error ? e.message : String(e);
            if (!control.signal.aborted) setError(`${t.failed}: ${reason === 'unreadable_answer' ? t.unreadable : reason}`);
        } finally {
            setProgress(null);
        }
    };

    const showPassage = async (at: string, index: number) => {
        if (open?.at === at && open.index === index) { setOpen(null); return; }
        const passage = await getPassage(boardId, source.id, index).catch(() => null);
        setOpen({ at, index, page: passage?.page, text: passage?.text ?? t.gone });
    };

    const uid = auth.currentUser?.uid;
    const canDelete = analysis && (isOwner || analysis.createdBy === uid || source.addedBy === uid);
    const byKind = (kind: FindingKind) => (analysis?.findings ?? []).filter(f => f.kind === kind);

    // On the page itself: the side panel it opens from has its own stacking order.
    return createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col text-sm">
                <div className="p-4 border-b border-slate-800 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                        <h3 className="text-base font-bold text-white break-words">{t.heading}: {source.title} <Hint id="private-analysis" /></h3>
                        <p className="text-xs text-slate-400 mt-1">🔒 {t.members}</p>
                    </div>
                    <button onClick={onClose} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {error && <p role="alert" className="text-rose-300 break-words">{error}</p>}
                    {analysis === undefined && <p className="text-slate-500">{t.loading}</p>}
                    {analysis && (
                        <>
                            <p className="text-slate-200 whitespace-pre-wrap leading-relaxed">{analysis.summary}</p>
                            <p className="text-xs text-amber-200/80">{t.check}</p>
                            {analysis.read < analysis.total && <p className="text-xs text-amber-300">{t.partial(analysis.read, analysis.total)}</p>}
                            {!analysis.findings.length && <p className="text-slate-400">{t.none}</p>}
                            {FINDING_KINDS.filter(kind => byKind(kind).length).map(kind => (
                                <section key={kind}>
                                    <h4 className="text-xs font-bold text-indigo-300 mb-1.5">{t.kinds[kind]}</h4>
                                    <ul className="space-y-2">
                                        {byKind(kind).map((finding, i) => {
                                            const at = `${kind}-${i}`;
                                            return (
                                                <li key={at} className="text-slate-300 leading-relaxed">
                                                    {finding.text}{' '}
                                                    {finding.refs.map(n => (
                                                        <button key={n} onClick={() => showPassage(at, n)} aria-expanded={open?.at === at && open.index === n}
                                                            className="mr-1 px-1.5 rounded bg-slate-800 text-indigo-300 hover:bg-slate-700 font-mono text-xs">§{n}</button>
                                                    ))}
                                                    {finding.quote
                                                        ? <span className="block text-xs text-slate-400 italic mt-0.5">«{finding.quote}» <span className="not-italic text-slate-500">§{finding.quoteRef}{finding.page ? `, ${t.page} ${finding.page}` : ''}</span></span>
                                                        : <span className="block text-xs text-amber-300/80 mt-0.5">⚠ {t.unquoted}</span>}
                                                    {open?.at === at && (
                                                        <blockquote className="mt-1.5 border-l-2 border-indigo-500/50 pl-3 text-xs text-slate-400 whitespace-pre-wrap break-words">§{open.index}{open.page ? `, ${t.page} ${open.page}` : ''}. {open.text}</blockquote>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </section>
                            ))}
                            <p className="text-[10px] font-mono text-slate-500">{analysis.createdByName} · {new Date(analysis.createdAt).toLocaleString()} · {analysis.model}</p>
                        </>
                    )}
                </div>

                <div className="p-4 border-t border-slate-800 space-y-3">
                    {progress ? (
                        <div className="flex items-center gap-3">
                            <span className="flex-1 text-slate-300" role="status">{t.progress}: {progress.done}/{progress.total}</span>
                            <button onClick={() => running.current?.abort()} className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">{t.stop}</button>
                        </div>
                    ) : (
                        <>
                            <p className="text-xs text-slate-400 leading-relaxed">{t.sends(hostOf(baseUrlOf(settings)), modelOf(settings))} {t.cost(requestsFor(source.chunks))}</p>
                            <label className="flex items-start gap-2 text-xs text-slate-200">
                                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="mt-0.5" />
                                {t.agree}
                            </label>
                            <div className="flex gap-3">
                                <button onClick={start} disabled={!agreed || analysis === undefined}
                                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed">
                                    {analysis ? t.again : t.start}
                                </button>
                                {canDelete && (
                                    <button onClick={() => { setOpen(null); deleteAnalysis(boardId, source.id).catch(e => setError(e.message)); }}
                                        className="px-3 py-2 rounded-lg text-slate-400 hover:text-rose-300">{t.remove}</button>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default DocumentAnalysis;
