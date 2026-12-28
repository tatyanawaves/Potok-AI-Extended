import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AISettings, Board, BoardMessage } from '../../types';
import { auth } from '../../services/firebase';
import { baseUrlOf, modelOf } from '../../services/llm';
import {
    DecisionDraft, DecisionField, DecisionSource, DecisionText, DecisionVersion, EMPTY_DECISION, FIELDS, MAX_FIELD, byEntry, discussionOf, sourceOf
} from '../../services/decisionsCore';
import { MAX_SHOWN, deleteDecision, findDecisions, saveDecision, subscribeToDecisions } from '../../services/decisions';
import { RichText } from '../RichText';
import FormulaButton from '../FormulaButton';
import { Hint } from '../Learning';
import { useConfirm } from '../Confirm';

/** The board's decision log: what was decided and why, with every version kept. */

const TEXT = {
    en: {
        heading: 'Decision log', close: 'Close', hint: 'Entries are not rewritten: each change becomes a new version, dated by the server. Earlier versions stay readable. The board’s bots can find decisions here.',
        create: 'New entry', find: 'Find in the discussion', stop: 'Stop', finding: 'Reading the discussion…',
        sends: (n: number, channel: string, host: string, model: string) => `The last ${n} messages of #${channel} will go to your AI provider: ${host}, model ${model}. You check every draft before it is saved.`,
        send: 'Send', cancel: 'Cancel', nothing: 'The model found no decisions in these messages.', unreadable: 'The model did not answer in the required form. Try another model.',
        drafts: 'Drafts by AI: check them against the discussion', check: 'Check and save', skip: 'Skip', empty: 'No decisions yet. Write the first one, or take it from a message with the 📋 button.', none: 'Nothing matches.',
        fields: { decision: 'Decision', reason: 'Why', hypothesis: 'Hypothesis', method: 'Method and data' }, required: 'required',
        withdrawn: 'Withdrawn', withdraw: 'The decision is withdrawn', save: 'Save', saveVersion: (n: number) => `Save as version ${n}`, saved: 'Saved.',
        edit: 'Change', history: (n: number) => `Earlier versions: ${n}`, version: 'version', from: 'From', remove: 'Delete',
        sure: 'Delete this decision with all its versions? This cannot be undone.', leave: 'Close without saving what you typed?', leaveYes: 'Close',
        conflict: 'Someone has just saved a newer version. Your text is still here: copy what you need, then open the entry again.', failed: 'It did not work', search: 'Search', limited: `The latest ${MAX_SHOWN} versions are shown; the board archive has them all.`, language: 'English'
    },
    ru: {
        heading: 'Журнал решений', close: 'Закрыть', hint: 'Записи не переписываются: каждая правка становится новой версией, дату ставит сервер. Прежние версии можно прочитать. Боты доски могут находить здесь решения.',
        create: 'Новая запись', find: 'Найти в обсуждении', stop: 'Остановить', finding: 'Читаю обсуждение…',
        sends: (n: number, channel: string, host: string, model: string) => `Последние сообщения канала #${channel} (${n}) уйдут вашему ИИ-провайдеру: ${host}, модель ${model}. Каждый черновик вы проверите до сохранения.`,
        send: 'Отправить', cancel: 'Отмена', nothing: 'Модель не нашла решений в этих сообщениях.', unreadable: 'Модель ответила не в том виде. Попробуйте другую модель.',
        drafts: 'Черновики ИИ: сверьте их с обсуждением', check: 'Проверить и сохранить', skip: 'Пропустить', empty: 'Решений пока нет. Запишите первое или возьмите его из сообщения кнопкой 📋.', none: 'Ничего не подходит.',
        fields: { decision: 'Решение', reason: 'Почему', hypothesis: 'Гипотеза', method: 'Метод и данные' }, required: 'обязательно',
        withdrawn: 'Отменено', withdraw: 'Решение отменено', save: 'Сохранить', saveVersion: (n: number) => `Сохранить как версию ${n}`, saved: 'Сохранено.',
        edit: 'Изменить', history: (n: number) => `Прежние версии: ${n}`, version: 'версия', from: 'Из', remove: 'Удалить',
        sure: 'Удалить это решение со всеми версиями? Вернуть его будет нельзя.', leave: 'Закрыть и не сохранять то, что вы написали?', leaveYes: 'Закрыть',
        conflict: 'Кто-то только что сохранил новую версию. Ваш текст остался здесь: скопируйте нужное и откройте запись заново.', failed: 'Не получилось', search: 'Поиск', limited: `Показаны последние ${MAX_SHOWN} версий, все есть в архиве доски.`, language: 'Russian'
    },
    kk: {
        heading: 'Шешімдер журналы', close: 'Жабу', hint: 'Жазбалар қайта жазылмайды: әр өзгеріс жаңа нұсқа болады, күнін сервер қояды. Бұрынғы нұсқаларды оқуға болады. Тақта боттары осындағы шешімдерді таба алады.',
        create: 'Жаңа жазба', find: 'Талқылаудан табу', stop: 'Тоқтату', finding: 'Талқылауды оқып жатырмын…',
        sends: (n: number, channel: string, host: string, model: string) => `#${channel} арнасының соңғы хабарламалары (${n}) AI провайдеріңізге жіберіледі: ${host}, модель ${model}. Әр жобаны сақтамас бұрын өзіңіз тексересіз.`,
        send: 'Жіберу', cancel: 'Бас тарту', nothing: 'Модель бұл хабарламалардан шешім таппады.', unreadable: 'Модель керекті түрде жауап бермеді. Басқа модельді қолданып көріңіз.',
        drafts: 'AI жобалары: талқылаумен салыстырыңыз', check: 'Тексеріп, сақтау', skip: 'Өткізу', empty: 'Әзірге шешім жоқ. Біріншісін жазыңыз немесе хабарламадан 📋 батырмасымен алыңыз.', none: 'Ештеңе сәйкес келмейді.',
        fields: { decision: 'Шешім', reason: 'Неге', hypothesis: 'Болжам', method: 'Әдіс және деректер' }, required: 'міндетті',
        withdrawn: 'Күші жойылған', withdraw: 'Шешімнің күші жойылды', save: 'Сақтау', saveVersion: (n: number) => `${n}-нұсқа ретінде сақтау`, saved: 'Сақталды.',
        edit: 'Өзгерту', history: (n: number) => `Бұрынғы нұсқалар: ${n}`, version: 'нұсқа', from: 'Қайдан:', remove: 'Жою',
        sure: 'Бұл шешімді барлық нұсқаларымен бірге жою керек пе? Қайтару мүмкін емес.', leave: 'Жазғаныңызды сақтамай жабу керек пе?', leaveYes: 'Жабу',
        conflict: 'Біреу жаңа ғана жаңа нұсқаны сақтады. Мәтініңіз осында қалды: керегін көшіріп алып, жазбаны қайта ашыңыз.', failed: 'Орындалмады', search: 'Іздеу', limited: `Соңғы ${MAX_SHOWN} нұсқа көрсетілген, барлығы тақта мұрағатында.`, language: 'Kazakh'
    }
};
type Words = typeof TEXT.ru;

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const textOf = (v: DecisionText): DecisionText => ({ decision: v.decision, reason: v.reason, hypothesis: v.hypothesis, method: v.method });

const Version: React.FC<{ v: DecisionVersion, t: Words, locale: string }> = ({ v, t, locale }) => (
    <div>
        {v.withdrawn && <span className="inline-block mb-1 px-2 py-0.5 rounded bg-rose-950/50 text-rose-300 text-xs">{t.withdrawn}</span>}
        <div className={`text-slate-100 whitespace-pre-wrap break-words ${v.withdrawn ? 'line-through decoration-slate-500' : ''}`}><RichText text={v.decision} /></div>
        {FIELDS.filter(f => f !== 'decision' && v[f]).map(f => (
            <div key={f} className="text-xs text-slate-400 whitespace-pre-wrap break-words mt-1"><b className="text-slate-300">{t.fields[f]}:</b> <RichText text={v[f]} /></div>
        ))}
        <p className="text-xs text-slate-500 mt-1.5 break-words">{t.version} {v.version} · {v.byName} · {new Date(v.at).toLocaleString(locale)}</p>
    </div>
);

/** What is being written: a new entry, one from a message or a draft, or a change of `previous`. */
interface Editing { text: DecisionText; start: string; withdrawn: boolean; source: DecisionSource | null; previous?: DecisionVersion; draft?: DecisionDraft }
const stateOf = (text: DecisionText, withdrawn: boolean) => JSON.stringify([textOf(text), withdrawn]);

interface Props {
    board: Board;
    settings: AISettings;
    channelName: string;
    messages: BoardMessage[];
    /** Opened from this message. */
    from?: BoardMessage;
    channelNames: Record<string, string>;
    onOpenSource: (source: DecisionSource) => void;
    onClose: () => void;
}

const DecisionLog: React.FC<Props> = ({ board, settings, channelName, messages, from, channelNames, onOpenSource, onClose }) => {
    const t = TEXT[settings.language as keyof typeof TEXT] ?? TEXT.ru;
    const locale = settings.language || 'ru';
    const confirm = useConfirm();
    const isOwner = board.ownerId === auth.currentUser?.uid;
    const [versions, setVersions] = useState<DecisionVersion[] | null>(null);
    const [editing, setEditing] = useState<Editing | null>(() => {
        if (!from) return null;
        const text = { ...EMPTY_DECISION, decision: from.content.trim().slice(0, MAX_FIELD) };
        return { text, start: stateOf(text, false), withdrawn: false, source: sourceOf(from) };
    });
    const [asking, setAsking] = useState(false);
    const [drafts, setDrafts] = useState<DecisionDraft[]>([]);
    const [opened, setOpened] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [busy, setBusy] = useState<'save' | 'find' | null>(null);
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const running = useRef<AbortController | null>(null);

    useEffect(() => subscribeToDecisions(board.id!, setVersions, e => setError(e.message)), [board.id]);
    useEffect(() => () => running.current?.abort(), []);

    const entries = byEntry(versions ?? []);
    const discussion = discussionOf(messages);
    const say = (e: unknown) => setError(e instanceof Error && e.message === 'unreadable_answer' ? t.unreadable : `${t.failed}: ${e instanceof Error ? e.message : e}`);
    const edit = (text: DecisionText, withdrawn = false, source: DecisionSource | null = null, more: Partial<Editing> = {}) => {
        setNote(''); setError('');
        setEditing({ text: textOf(text), withdrawn, source, start: stateOf(text, withdrawn), ...more });
    };

    const close = async () => {
        const typed = editing && editing.text.decision.trim() && stateOf(editing.text, editing.withdrawn) !== editing.start;
        if (typed && !(await confirm({ message: t.leave, confirmLabel: t.leaveYes, danger: true }))) return;
        onClose();
    };

    const save = async () => {
        if (!editing) return;
        const text = textOf(editing.text);
        for (const f of FIELDS) text[f] = text[f].trim();
        setBusy('save'); setError(''); setNote('');
        try {
            await saveDecision(board.id!, text, editing.withdrawn, editing.source, settings.agentName, editing.previous);
            if (editing.draft) setDrafts(list => list.filter(d => d !== editing.draft));
            setEditing(null);
            setNote(t.saved);
        } catch (e) {
            // The rules refuse a version that is already there.
            if (editing.previous && (e as { code?: string }).code === 'permission-denied') setError(t.conflict); else say(e);
        } finally { setBusy(null); }
    };

    const find = async () => {
        const control = running.current = new AbortController();
        setAsking(false); setBusy('find'); setError(''); setNote(t.finding);
        try {
            const found = await findDecisions(discussion, settings, t.language, control.signal);
            setDrafts(found);
            setNote(found.length ? '' : t.nothing);
        } catch (e) {
            setNote('');
            if (!control.signal.aborted) say(e);
        } finally { setBusy(null); }
    };

    const remove = async (entry: string) => {
        if (!(await confirm({ message: t.sure, confirmLabel: t.remove, danger: true }))) return;
        setError(''); setNote('');
        try { await deleteDecision(board.id!, entry); } catch (e) { say(e); }
    };

    const wanted = search.trim().toLowerCase();
    const shown = entries.filter(([v]) => !wanted || [...FIELDS.map(f => v[f]), v.byName].join(' ').toLowerCase().includes(wanted));
    const plain = 'px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40';
    const main = 'px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40';
    const sourceLine = (s: DecisionSource) => (
        <button onClick={() => onOpenSource(s)} disabled={Boolean(editing)} className="text-xs text-indigo-300 enabled:hover:underline text-left break-words">
            {t.from} #{channelNames[s.channelId] ?? '…'}: {s.authorName}, {new Date(s.at).toLocaleString(locale)}
        </button>
    );

    return createPortal(
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col text-sm text-slate-300">
                <div className="p-4 border-b border-slate-800 space-y-3">
                    <div className="flex items-start gap-3">
                        <h3 className="flex-1 min-w-0 text-base font-bold text-white break-words">{t.heading}{versions ? ` · ${entries.length}` : ''} <Hint id="decisions" /></h3>
                        <button onClick={close} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">{t.hint}</p>
                    {!editing && (
                        <div className="flex flex-wrap gap-2 text-xs">
                            <button onClick={() => edit(EMPTY_DECISION)} className={main}>{t.create}</button>
                            {busy === 'find'
                                ? <button onClick={() => running.current?.abort()} className={plain}>{t.stop}</button>
                                : <button onClick={() => { setAsking(true); setNote(''); setError(''); }} disabled={!discussion.length || asking} className={plain}>{t.find}</button>}
                        </div>
                    )}
                    {asking && !editing && (
                        <div className="border border-amber-500/30 bg-amber-950/20 rounded-lg p-3 text-xs space-y-2">
                            <p className="leading-relaxed break-words">{t.sends(discussion.length, channelName, hostOf(baseUrlOf(settings)), modelOf(settings))}</p>
                            <div className="flex gap-2">
                                <button onClick={find} className={main}>{t.send}</button>
                                <button onClick={() => setAsking(false)} className={plain}>{t.cancel}</button>
                            </div>
                        </div>
                    )}
                    <p role="status" className="text-xs text-emerald-300">{note}</p>
                    {error && <p role="alert" className="text-xs text-rose-300 break-words">{error}</p>}
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {editing ? (
                        <form onSubmit={e => { e.preventDefault(); save(); }} className="space-y-3">
                            {editing.source && sourceLine(editing.source)}
                            {FIELDS.map((f: DecisionField) => (
                                <div key={f}><label className="block text-xs">{t.fields[f]}{f === 'decision' ? ` (${t.required})` : ''}
                                    <textarea id={`decision-${f}`} value={editing.text[f]} maxLength={MAX_FIELD} rows={f === 'decision' ? 3 : 2} disabled={busy === 'save'}
                                        onChange={e => { const value = e.target.value; setEditing(now => now && { ...now, text: { ...now.text, [f]: value } }); }}
                                        className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-slate-200" />
                                </label>
                                <span className="text-xs"><FormulaButton fieldId={`decision-${f}`} value={editing.text[f]} maxLength={MAX_FIELD} disabled={busy === 'save'} language={settings.language}
                                    onChange={value => setEditing(now => now && { ...now, text: { ...now.text, [f]: value } })} /></span></div>
                            ))}
                            {editing.previous && (
                                <label className="flex items-center gap-2 text-xs">
                                    <input type="checkbox" checked={editing.withdrawn} onChange={e => { const withdrawn = e.target.checked; setEditing(now => now && { ...now, withdrawn }); }} />{t.withdraw}
                                </label>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <button className={main} disabled={busy === 'save' || !editing.text.decision.trim()
                                    || Boolean(editing.previous && stateOf(editing.text, editing.withdrawn) === editing.start)}>
                                    {editing.previous ? t.saveVersion(editing.previous.version + 1) : t.save}
                                </button>
                                <button type="button" onClick={() => { setEditing(null); setError(''); }} disabled={busy === 'save'} className={plain}>{t.cancel}</button>
                            </div>
                        </form>
                    ) : (
                        <>
                            {drafts.length > 0 && (
                                <section className="space-y-2">
                                    <h4 className="text-xs font-bold text-amber-300">{t.drafts}</h4>
                                    {drafts.map((d, i) => (
                                        <div key={i} className="border border-amber-500/30 rounded-xl p-3 space-y-1.5">
                                            <p className="text-slate-100 break-words">{d.text.decision}</p>
                                            {d.text.reason && <p className="text-xs text-slate-400 break-words"><b>{t.fields.reason}:</b> {d.text.reason}</p>}
                                            {sourceLine(d.source)}
                                            <div className="flex gap-4 text-xs">
                                                <button onClick={() => edit(d.text, false, d.source, { draft: d })} className="text-indigo-300 hover:underline">{t.check}</button>
                                                <button onClick={() => setDrafts(list => list.filter(x => x !== d))} className="text-slate-400 hover:underline">{t.skip}</button>
                                            </div>
                                        </div>
                                    ))}
                                </section>
                            )}
                            {entries.length > 0 && (
                                <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500" />
                            )}
                            {versions && !shown.length && <p className="text-slate-500">{entries.length ? t.none : t.empty}</p>}
                            <ul className="space-y-2">
                                {shown.map(([latest, ...earlier]) => (
                                    <li key={latest.entry} className="border border-slate-800 rounded-xl p-3">
                                        <Version v={latest} t={t} locale={locale} />
                                        {latest.source && <div className="mt-1">{sourceLine(latest.source)}</div>}
                                        <div className="flex flex-wrap gap-4 mt-2 text-xs">
                                            <button onClick={() => edit(latest, latest.withdrawn, latest.source, { previous: latest })} className="text-indigo-300 hover:underline">{t.edit}</button>
                                            {earlier.length > 0 && (
                                                <button onClick={() => setOpened(opened === latest.entry ? null : latest.entry)} aria-expanded={opened === latest.entry} className="text-slate-400 hover:underline">{t.history(earlier.length)}</button>
                                            )}
                                            {isOwner && <button onClick={() => remove(latest.entry)} className="text-rose-300 hover:underline">{t.remove}</button>}
                                        </div>
                                        {opened === latest.entry && (
                                            <div className="mt-3 pl-3 border-l border-slate-700 space-y-3">
                                                {earlier.map(v => <Version key={v.version} v={v} t={t} locale={locale} />)}
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            {versions?.length === MAX_SHOWN && <p className="text-xs text-slate-500">{t.limited}</p>}
                        </>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default DecisionLog;
