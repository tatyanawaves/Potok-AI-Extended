import React, { useEffect, useState } from 'react';
import { db } from '../../services/firebase';
import { BoardInvite, inviteUrl, openInvite, watchInvite, withdrawInvites } from '../../services/invites';

/** For a board's owner: a link that lets people join by themselves. */
const InviteLink: React.FC<{ board: { id: string, name: string }, ownerName: string, t: any }> = ({ board, ownerName, t }) => {
    const [invite, setInvite] = useState<BoardInvite | null>(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState('');
    useEffect(() => watchInvite(db, board.id, setInvite), [board.id]);

    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setNote('');
        try { await work(); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
    };

    if (!invite) return (
        <>
            <button
                disabled={busy}
                onClick={() => run(async () => { await openInvite(db, board, ownerName); })}
                className="w-full py-2 rounded-lg bg-cyan-900/30 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono uppercase tracking-wider hover:bg-cyan-900/50 transition-colors disabled:opacity-50"
            >
                {t.inviteByLink || 'Пригласить по ссылке'}
            </button>
            {note && <p role="status" className="text-[11px] text-slate-400">{note}</p>}
        </>
    );

    const url = inviteUrl(window.location.origin, board.id, invite.token);
    return (
        <section className="space-y-2 rounded-lg border border-cyan-500/30 p-2">
            <input
                readOnly value={url} onFocus={e => e.target.select()}
                aria-label={t.inviteByLink || 'Пригласить по ссылке'}
                className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-[11px] text-slate-200"
            />
            <p className="text-[11px] text-slate-400">
                {(t.inviteHint || 'По ссылке на доску войдёт любой, у кого она есть. Действует до {date}.')
                    .replace('{date}', new Date(invite.expiresAt).toLocaleDateString())}
            </p>
            <div className="flex gap-2 text-[11px]">
                <button
                    onClick={() => run(async () => { await navigator.clipboard.writeText(url); setNote(t.inviteCopied || 'Ссылка скопирована'); })}
                    className="flex-1 py-1.5 rounded bg-cyan-700 text-white hover:bg-cyan-600"
                >
                    {t.inviteCopy || 'Скопировать'}
                </button>
                <button
                    disabled={busy}
                    onClick={() => run(async () => { await withdrawInvites(db, board.id); setNote(t.inviteOffDone || 'Ссылка отключена'); })}
                    className="flex-1 py-1.5 rounded border border-slate-700 text-slate-300 hover:text-rose-300 disabled:opacity-50"
                >
                    {t.inviteOff || 'Отключить'}
                </button>
            </div>
            {note && <p role="status" className="text-[11px] text-slate-400">{note}</p>}
        </section>
    );
};

export default InviteLink;
