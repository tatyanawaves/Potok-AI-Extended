import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { Language, ReviewCard, ReviewEvaluation, ReviewListItem, ReviewOperation, ReviewSnapshot } from '../types';
import { auth } from '../services/firebase';
import type { FollowedProfile } from '../services/social';
import { getReview, initialSnapshot, listReviews, reviewConfig, reviewRequest, reviewUiEnabled } from '../services/independentReview';
import { reviewText } from './independentReviewText';

const blank: ReviewEvaluation = { answer: '', condition: '', sources: '', rationale: '' };
const input = 'block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';
const action = 'rounded-full border border-slate-600 px-3 py-1.5 text-sm hover:border-cyan-400 disabled:opacity-40';
type Labels = typeof reviewText.en;
type ExportKey = 'snapshot' | 'A' | 'B' | 'resolution';
/** Text the reviewer typed but has not saved, by review id. Memory only, own account only. */
type Unsaved = Record<string, ReviewEvaluation>;
type Packet = Partial<Record<ExportKey, unknown>> & { reviewId: string; recipient: 'self'; revealedAt: string };
const ReviewContext = createContext<{
    t: Labels; available: boolean; createEnabled: boolean;
    open: (snapshot?: ReviewSnapshot) => void;
} | null>(null);

export function ReviewAction({ text, at, kind }: { text: string; at?: number; kind?: ReviewSnapshot['kind'] }) {
    const review = useContext(ReviewContext);
    if (!review?.createEnabled || !text.trim()) return null;
    return <button type="button" className={action} onClick={() => review.open(initialSnapshot(text, at, kind))}
        aria-label={review.t.start} title={review.t.start}>✓✓</button>;
}

export function ReviewInboxButton() {
    const review = useContext(ReviewContext);
    if (!review?.available) return null;
    return <button type="button" className={action} onClick={() => review.open()}
        aria-label={review.t.title} title={review.t.title}>✓✓ <span className="hidden lg:inline">{review.t.title}</span></button>;
}

export function ReviewProvider({ language, contacts, children }: {
    language: Language; contacts: FollowedProfile[]; children: React.ReactNode;
}) {
    const t: Labels = reviewText[language] ?? reviewText.en;
    const [uid, setUid] = useState(auth.currentUser?.uid);
    const uidRef = useRef(uid);
    const unsaved = useRef<Unsaved>({});
    const [config, setConfig] = useState({ available: false, createEnabled: false });
    const [open, setOpen] = useState<{ snapshot?: ReviewSnapshot } | null>(null);
    useEffect(() => {
        if (!reviewUiEnabled) return;
        return onAuthStateChanged(auth, user => {
            if (uidRef.current === user?.uid) return;
            uidRef.current = user?.uid;
            unsaved.current = {};
            setOpen(null);
            setConfig({ available: false, createEnabled: false });
            setUid(user?.uid);
        });
    }, []);
    useEffect(() => {
        setOpen(null);
        setConfig({ available: false, createEnabled: false });
        if (!reviewUiEnabled || !uid) return;
        const controller = new AbortController();
        reviewConfig(controller.signal).then(setConfig).catch(() => {});
        return () => controller.abort();
    }, [uid]);

    return <ReviewContext.Provider value={{ t, ...config, open: snapshot => setOpen({ snapshot }) }}>
        {children}
        {uid && auth.currentUser?.uid === uid && open && config.available && <div key={uid} className="contents"><ReviewDialog t={t} contacts={contacts}
            uid={uid} unsaved={unsaved.current} snapshot={open.snapshot} createEnabled={config.createEnabled} close={() => setOpen(null)} /></div>}
    </ReviewContext.Provider>;
}

function Field({ label, value, set, max = 4000, multiline = false, required = false }: {
    label: string; value: string; set: (text: string) => void; max?: number; multiline?: boolean; required?: boolean;
}) {
    return <label className="block space-y-1 text-sm"><span>{label}</span>
        {multiline
            ? <textarea className={input} rows={3} maxLength={max} value={value} required={required}
                onChange={event => set(event.target.value)} />
            : <input className={input} maxLength={max} value={value} required={required}
                onChange={event => set(event.target.value)} />}
    </label>;
}

const roleLabel = (role: string, t: Labels) => role === 'A' ? t.reviewerA : role === 'B' ? t.reviewerB : t.organizer;

function Snapshot({ snapshot, t }: { snapshot: ReviewSnapshot; t: Labels }) {
    return <dl className="grid gap-2 break-words rounded-xl border border-slate-700 p-3 text-sm">
        <div><dt className="font-semibold">{t.version}</dt><dd>{snapshot.version}</dd></div>
        <div><dt className="font-semibold">{t.kind}</dt><dd>{t[snapshot.kind]}</dd></div>
        <div><dt className="font-semibold">{t.material}</dt><dd className="whitespace-pre-wrap">{snapshot.text}</dd></div>
        <div><dt className="font-semibold">{t.instruction}</dt><dd className="whitespace-pre-wrap">{snapshot.instruction}</dd></div>
        <div><dt className="font-semibold">{t.sources}</dt><dd className="whitespace-pre-wrap">{snapshot.sources}</dd></div>
        <div><dt className="font-semibold">{t.categories}</dt><dd>{snapshot.categories.join(' · ')}</dd></div>
        <div><dt className="font-semibold">{t.files}</dt><dd>{t.none}</dd></div>
    </dl>;
}

function Evaluation({ value, t }: { value: ReviewEvaluation; t: Labels }) {
    return <dl className="space-y-2 break-words whitespace-pre-wrap text-sm">
        {(['answer','condition','sources','rationale'] as const).map(key => value[key] ?
            <div key={key}><dt className="font-semibold">{t[key]}</dt><dd>{value[key]}</dd></div> : null)}
    </dl>;
}

function ReviewDialog({ uid, unsaved, t, contacts, snapshot, createEnabled, close }: {
    uid: string; unsaved: Unsaved; t: Labels; contacts: FollowedProfile[]; snapshot?: ReviewSnapshot; createEnabled: boolean; close: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [material, setMaterial] = useState<ReviewSnapshot>(() => snapshot ?? initialSnapshot());
    const [categories, setCategories] = useState('');
    const [reviewers, setReviewers] = useState({ reviewerA: '', reviewerB: '' });
    const [permission, setPermission] = useState(false);
    const [mode, setMode] = useState<'list' | 'create' | 'preview' | 'detail'>(snapshot ? 'create' : 'list');
    const [items, setItems] = useState<ReviewListItem[]>([]);
    const [id, setId] = useState<string>();
    const [card, setCard] = useState<ReviewCard>();
    const [evaluation, setEvaluation] = useState(blank);
    const [proposal, setProposal] = useState({ answer: '', rationale: '' });
    const [discussion, setDiscussion] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<'submit' | 'reveal' | 'archive' | string>();
    const [exportChoice, setExportChoice] = useState<Partial<Record<ExportKey, boolean>>>({});
    const [packet, setPacket] = useState<Packet>();
    const [renew, setRenew] = useState(0);
    const last = useRef<{ fingerprint: string; key: string } | null>(null);
    const running = useRef(false);
    const epoch = useRef(0);

    // The card is cleared and refetched when the tab is hidden, so typed text is put back from here.
    const showCard = (data: ReviewCard) => {
        if (data.ownSubmission || data.revealedAt || data.archivedAt) delete unsaved[data.id];
        setCard(data);
        setEvaluation(unsaved[data.id] ?? data.draft ?? blank);
    };
    const editEvaluation = (next: ReviewEvaluation) => {
        if (id) unsaved[id] = next;
        setEvaluation(next);
    };

    useEffect(() => { dialog.current?.showModal(); }, []);
    useEffect(() => {
        const onVisibility = () => {
            if (document.hidden) {
                ++epoch.current;
                setCard(undefined);
                setPacket(undefined);
                setEvaluation(blank);
            } else {
                setRenew(v => v + 1);
            }
        };
        const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) onVisibility(); };
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pageshow', onPageShow);
        return () => {
            ++epoch.current;
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pageshow', onPageShow);
        };
    }, []);
    useEffect(() => {
        if (mode !== 'list' && (mode !== 'detail' || !id)) return;
        const controller = new AbortController();
        const revision = epoch.current;
        const active = () => !controller.signal.aborted && epoch.current === revision && !document.hidden;
        const promise = mode === 'list'
            ? listReviews(controller.signal).then(rows => { if (active()) setItems(rows); })
            : getReview(id!, controller.signal).then(data => {
                if (active()) showCard(data);
            });
        promise.catch(e => { if (active()) { setCard(undefined); setPacket(undefined); setError(safeError(e)); } });
        return () => controller.abort();
    }, [id, mode, renew, t.failed]);
    const contactsById = new Map(contacts.map(contact => [contact.uid, contact.name]));
    const nameOf = (id: string) => id === uid ? t.self : contactsById.get(id) || id;
    const members = card?.members ?? [];
    const submitted = members.filter(m => m.role !== 'organizer' && m.submitted && !m.revoked).length;
    const organizer = card?.role === 'organizer';
    const canEdit = Boolean(card && !card.archivedAt);
    const pack = { ...material, categories: categories.split('\n').map(line => line.trim()).filter(Boolean) };
    const previewValid = pack.categories.length > 0 && pack.categories.length <= 12 &&
        pack.categories.every(x => x.length <= 100) && pack.text.length <= 18000 &&
        Boolean(reviewers.reviewerA && reviewers.reviewerB && reviewers.reviewerA !== reviewers.reviewerB);
    const pendingRecipient = confirm?.startsWith('revoke:') ? confirm.slice(7) : undefined;
    const safeError = (e: unknown) => e instanceof Error && e.message === 'rate_limited' ? t.rateLimited :
        e instanceof Error && e.message === 'limit_reached' ? t.limitReached :
        e instanceof Error && e.message === 'reviewer_unavailable' ? t.reviewerUnavailable :
        e instanceof Error && e.message === 'invalid_stage' ? t.stageChanged :
        e instanceof Error && e.message === 'invalid_data' ? t.invalid : t.failed;

    async function change(op: ReviewOperation, payload: object = {}) {
        if (running.current) return;
        const target = op === 'create' ? undefined : id;
        const fingerprint = JSON.stringify([op, target, payload]);
        if (last.current?.fingerprint !== fingerprint) last.current = { fingerprint, key: crypto.randomUUID() };
        running.current = true;
        setBusy(true); setError(''); setConfirm(undefined); setPacket(undefined);
        const revision = epoch.current;
        try {
            const data = await reviewRequest<ReviewCard>(op, target, payload, last.current.key);
            // Keep anything typed while the save was on its way.
            if (op === 'draft' && unsaved[data.id] === payload) delete unsaved[data.id];
            if (epoch.current === revision && !document.hidden) {
                setId(data.id); showCard(data);
                setMode('detail'); setDiscussion('');
            }
            last.current = null;
        } catch (e) {
            if (epoch.current === revision) setError(safeError(e));
        } finally {
            setBusy(false); running.current = false;
        }
    }

    async function exportPacket(format?: 'json' | 'csv' | 'txt') {
        const revision = epoch.current;
        setError('');
        try {
            const current = await reviewRequest<Packet>('export', id, exportChoice);
            if (epoch.current !== revision || document.hidden) return;
            if (!format) { setPacket(current); return; }
            if (!packet || JSON.stringify(packet) !== JSON.stringify(current)) {
                setPacket(current); setError(t.stageChanged); return;
            }
            const rows = Object.entries(current);
            // Encode JSON cells as data, with a leading quote for spreadsheet formulas.
            const csvCell = (value: string) => '"' + (/^[=+@\-\t\r\n]/.test(value) ? "'" : '') + value.replace(/"/g, '""') + '"';
            const label = (key: string) => key === 'snapshot' ? t.material : key === 'A' ? t.reviewerA :
                key === 'B' ? t.reviewerB : key === 'resolution' ? t.resolution : key;
            const readable = (value: unknown, depth = 0): string => value != null && typeof value === 'object'
                ? Object.entries(value).map(([key, content]) =>
                    '  '.repeat(depth) + key + (typeof content === 'object' ? '\n' : '  ') + readable(content, depth + 1)).join('\n')
                : String(value ?? '');
            const report = rows.map(([key, value]) => label(key) + '\n' + readable(value, 1)).join('\n\n');
            const data = format === 'json' ? JSON.stringify(current, null, 2) : format === 'csv'
                ? ['section,data', ...rows.map(([key, value]) => csvCell(key) + ',' + csvCell(JSON.stringify(value)))].join('\r\n')
                : report;
            const url = URL.createObjectURL(new Blob([data], { type: format === 'json' ? 'application/json' : 'text/' + (format === 'csv' ? 'csv' : 'plain') }));
            const anchor = document.createElement('a');
            anchor.href = url; anchor.download = 'neon-review-' + current.reviewId + '.' + format;
            anchor.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { if (epoch.current === revision) { setPacket(undefined); setError(safeError(e)); } }
    }

    const refresh = () => {
        ++epoch.current; setCard(undefined); setPacket(undefined); setError(''); setRenew(n => n + 1);
    };

    return <dialog ref={dialog} onCancel={close} className="mx-auto max-h-[92dvh] w-[min(96vw,52rem)] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 text-slate-100 backdrop:bg-black/70 sm:p-6" aria-labelledby="review-title">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 id="review-title" className="text-lg font-semibold">{t.title}</h2>
            <div className="flex gap-2">
                {mode !== 'list' && <button className={action} disabled={busy} onClick={() => { setCard(undefined); setPacket(undefined); setMode('list'); }}>{t.inbox}</button>}
                <button className={action} onClick={close} aria-label={t.close}>×</button>
            </div>
        </header>
        {error && <p role="alert" className="mb-3 text-amber-300">{error}</p>}

        {mode === 'list' && <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
                {createEnabled && <button className={action} onClick={() => setMode('create')}>{t.start}</button>}
                <button className={action} onClick={refresh}>{t.refresh}</button>
            </div>
            {items.length === 0 && <p className="text-slate-400">{t.empty}</p>}
            {items.map(item => <button key={item.id} className={input + ' text-left'} onClick={() => {
                setId(item.id); setCard(undefined); setConfirm(undefined); setMode('detail');
            }}>
                {roleLabel(item.role, t)} · {new Date(item.created_at).toLocaleString()} · {item.archived_at ? t.archived :
                    item.accepted_at ? (item.revealed_at ? t.revealed : t.waiting) : t.invitation}
            </button>)}
        </div>}

        {mode === 'create' && <form className="space-y-3" onSubmit={event => {
            event.preventDefault(); if (previewValid && createEnabled) { setPermission(false); setMode('preview'); }
        }}>
            <p className="text-sm text-slate-400">{t.pilot}</p>
            <label className="block space-y-1 text-sm"><span>{t.kind}</span>
                <select className={input} value={material.kind} onChange={event => setMaterial({ ...material, kind: event.currentTarget.value as ReviewSnapshot['kind'] })}>
                    {(['excerpt','calculation','document','result'] as const).map(kind => <option key={kind} value={kind}>{t[kind]}</option>)}
                </select>
            </label>
            <Field label={t.material} value={material.text} set={text => setMaterial({ ...material, text })} max={18000} multiline required />
            <Field label={t.version} value={material.version} set={version => setMaterial({ ...material, version })} max={240} required />
            <Field label={t.instruction} value={material.instruction} set={instruction => setMaterial({ ...material, instruction })} multiline required />
            <Field label={t.sources} value={material.sources} set={sources => setMaterial({ ...material, sources })} multiline required />
            <Field label={t.categories} value={categories} set={setCategories} max={1300} multiline required />
            {(['reviewerA','reviewerB'] as const).map(key => <label className="block space-y-1 text-sm" key={key}><span>{t[key]}</span>
                <select className={input} required value={reviewers[key]} onChange={event => setReviewers({ ...reviewers, [key]: event.currentTarget.value })}>
                    <option value="">{t.chooseContact}</option>
                    {contacts.filter(contact => contact.uid !== uid).map(contact => <option key={contact.uid} value={contact.uid}>{contact.name}</option>)}
                </select>
            </label>)}
            <button className={action} disabled={!previewValid || !createEnabled}>{t.preview}</button>
        </form>}

        {mode === 'preview' && <div className="space-y-3">
            <h3 className="font-semibold">{t.preview}</h3>
            <Snapshot snapshot={pack} t={t} />
            <p className="break-words">{t.audience} · {t.organizer}: {t.self} · {t.reviewerA}: {nameOf(reviewers.reviewerA)} · {t.reviewerB}: {nameOf(reviewers.reviewerB)}</p>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={permission} onChange={e => setPermission(e.target.checked)} />{t.permission}</label>
            <div className="flex flex-wrap gap-2">
                <button className={action} onClick={() => setMode('create')} disabled={busy}>{t.edit}</button>
                <button className={action} disabled={!permission || busy || !createEnabled}
                    onClick={() => void change('create', { ...reviewers, snapshot: pack, permission })}>{t.sendInvitations}</button>
            </div>
        </div>}

        {mode === 'detail' && <div className="space-y-4">
            <button className={action} disabled={busy} onClick={refresh}>{t.refresh}</button>
            {!card && !error && <p role="status">{t.loading}</p>}
            {card?.invited && <section className="space-y-2">
                <p>{t.invitation} · {roleLabel(card.role, t)} · {t.organizer}: {nameOf(card.organizer)}</p>
                <button className={action} disabled={busy || Boolean(card.archivedAt)} onClick={() => void change('accept')}>{t.accept}</button>
            </section>}
            {card?.snapshot && <>
                {card.archivedAt && <p>{t.archived}</p>}
                <Snapshot snapshot={card.snapshot} t={t} />
                <ul className="space-y-2">
                    {members.map(member => <li key={member.uid} className="flex flex-wrap items-center justify-between gap-2 break-all text-sm">
                        <span>{roleLabel(member.role, t)} · {nameOf(member.uid)} · {member.revoked ? t.revoked :
                            member.role === 'organizer' ? t.active : member.submitted ? t.submitted : t.waiting}</span>
                        {canEdit && organizer && member.role !== 'organizer' && !member.revoked &&
                            <button className={action} onClick={() => setConfirm('revoke:' + member.uid)} disabled={busy}>{t.revoke}</button>}
                    </li>)}
                </ul>
                {!organizer && !card.revealedAt && !card.ownSubmission && canEdit && <section className="space-y-2">
                    <h3 className="font-semibold">{t.draft}</h3>
                    {(['answer','condition','sources','rationale'] as const).map(key => <div key={key}><Field label={t[key]}
                        multiline={key === 'sources' || key === 'rationale'} max={6000} value={evaluation[key]}
                        set={value => editEvaluation({ ...evaluation, [key]: value })} /></div>)}
                    <div className="flex flex-wrap gap-2">
                        <button className={action} disabled={busy} onClick={() => void change('draft', evaluation)}>{t.saveDraft}</button>
                        <button className={action} disabled={busy || !evaluation.answer.trim() || !evaluation.sources.trim() || !evaluation.rationale.trim()}
                            onClick={() => setConfirm('submit')}>{t.submit}</button>
                    </div>
                </section>}
                {card.ownSubmission && !card.revealedAt && <section className="space-y-2">
                    <h3 className="font-semibold">{t.own}</h3><Evaluation value={card.ownSubmission} t={t} />
                </section>}
                {!card.revealedAt && organizer && canEdit && <button className={action} disabled={busy || submitted !== 2}
                    onClick={() => setConfirm('reveal')}>{t.reveal} ({submitted}/2)</button>}
                {card.revealedAt && <>
                    <p className="font-semibold">{card.submissions?.[0]?.evaluation.answer.trim() === card.submissions?.[1]?.evaluation.answer.trim() &&
                        card.submissions?.[0]?.evaluation.condition?.trim() === card.submissions?.[1]?.evaluation.condition?.trim() ? t.match : t.difference}</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{card.submissions?.map(sub => <section key={sub.role} className="rounded-xl border border-slate-700 p-3">
                        <h3 className="mb-2 font-semibold">{roleLabel(sub.role, t)} · {new Date(sub.at).toLocaleString()}</h3>
                        <Evaluation value={sub.evaluation} t={t} />
                    </section>)}</div>
                    <section className="space-y-2">
                        <h3 className="font-semibold">{t.discussion}</h3>
                        <p className="text-sm text-slate-400">{t.protocol}</p>
                        {(card.events ?? []).filter(event => event.kind === 'discuss').map(event =>
                            <p key={event.id} className="whitespace-pre-wrap break-words text-sm">{nameOf(event.uid)} · {event.details.text}</p>)}
                        {canEdit && <><Field label={t.comment} value={discussion} set={setDiscussion} multiline />
                            <button className={action} disabled={busy || !discussion.trim()}
                                onClick={() => void change('discuss', { text: discussion })}>{t.add}</button></>}
                    </section>
                    <section className="space-y-2">
                        <h3 className="font-semibold">{t.resolution}</h3>
                        {card.proposal ? <>
                            <p className="whitespace-pre-wrap break-words">{card.proposal.answer}</p>
                            <p className="whitespace-pre-wrap break-words text-slate-300">{card.proposal.rationale}</p>
                            <p>{card.approvals?.some(a => !a.approved) ? t.disagreed :
                                card.approvals?.filter(a => a.approved).length === 2 ? t.agreed : t.pendingApproval}</p>
                            {card.approvals?.map(a => <p key={a.role} className="text-sm">{roleLabel(a.role, t)} · {a.approved ? t.approve : t.disagree} · {new Date(a.at).toLocaleString()}</p>)}
                            {!organizer && canEdit && !card.approvals?.some(a => a.role === card.role) && <div className="flex flex-wrap gap-2">
                                <button className={action} disabled={busy} onClick={() => void change('approve', { approved: true })}>{t.approve}</button>
                                <button className={action} disabled={busy} onClick={() => void change('approve', { approved: false })}>{t.disagree}</button>
                            </div>}
                        </> : organizer && canEdit && <>
                            <Field label={t.answer} value={proposal.answer} set={answer => setProposal({ ...proposal, answer })} />
                            <Field label={t.rationale} value={proposal.rationale} set={rationale => setProposal({ ...proposal, rationale })} multiline />
                            <button className={action} disabled={busy || !proposal.answer.trim() || !proposal.rationale.trim()}
                                onClick={() => void change('propose', proposal)}>{t.propose}</button>
                        </>}
                    </section>
                    <section className="space-y-2">
                        <h3 className="font-semibold">{t.export}</h3>
                        <p className="text-sm text-slate-400">{t.exportNotice}</p>
                        <div className="flex flex-wrap gap-3">
                            {([['snapshot',t.material],['A',t.reviewerA],['B',t.reviewerB],['resolution',t.resolution]] as const).map(([key,label]) =>
                                <label className="flex gap-1 text-sm" key={key}><input type="checkbox" checked={Boolean(exportChoice[key])}
                                    disabled={key === 'resolution' && !card.proposal} onChange={event => {
                                        setExportChoice({ ...exportChoice, [key]: event.target.checked }); setPacket(undefined);
                                    }} />{label}</label>)}
                        </div>
                        <button className={action} disabled={!Object.values(exportChoice).some(Boolean)} onClick={() => void exportPacket()}>{t.preview}</button>
                        {packet && <><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-slate-950 p-3 text-xs">
                            {JSON.stringify(packet, null, 2)}</pre><div className="flex gap-2">
                            {(['json','csv','txt'] as const).map(format => <button className={action} key={format}
                                onClick={() => void exportPacket(format)}>{format.toUpperCase()}</button>)}
                        </div></>}
                    </section>
                </>}
                <details><summary>{t.audit}</summary><ol className="space-y-1 text-sm">
                    {(card.events ?? []).map(e => <li key={e.id}>
                        {(t.events as Record<string, string>)[e.kind] ?? e.kind} · {nameOf(e.uid)} · {new Date(e.at).toLocaleString()}
                    </li>)}
                </ol></details>
                {organizer && canEdit && <button className={action} onClick={() => setConfirm('archive')} disabled={busy}>{t.archive}</button>}
            </>}
            {confirm && <div className="space-y-2 rounded-xl border border-amber-600 p-3" role="alert">
                <p>{confirm === 'submit' ? t.submitWarning : confirm === 'reveal' ?
                    t.revealWarning + ' ' + members.filter(m => m.accepted && !m.revoked).map(m => nameOf(m.uid)).join(', ') :
                    pendingRecipient ? t.revokeWarning + ' ' + nameOf(pendingRecipient) : t.archiveWarning}</p>
                <div className="flex gap-2"><button className={action} onClick={() => setConfirm(undefined)}>{t.cancel}</button>
                    <button className={action} disabled={busy} onClick={() => {
                        if (confirm === 'submit') void change('submit', evaluation);
                        else if (confirm === 'reveal') void change('reveal', { confirmed: true });
                        else if (pendingRecipient) void change('revoke', { member: pendingRecipient });
                        else void change('archive');
                    }}>{t.confirm}</button></div>
            </div>}
        </div>}
    </dialog>;
}
