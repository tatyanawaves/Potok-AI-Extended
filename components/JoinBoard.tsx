import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { db } from '../services/firebase';
import { getBoard } from '../services/boards';
import { BoardInvite, joinBoard, readInvite } from '../services/invites';

/** Where an invite link leads: which board it is, and a button to join it. */
const JoinBoard: React.FC<{ uid: string | null, name: string, t: any }> = ({ uid, name, t }) => {
    const { boardId = '', token = '' } = useParams();
    const navigate = useNavigate();
    const [invite, setInvite] = useState<BoardInvite | null | undefined>(undefined);
    const [error, setError] = useState('');
    const [joining, setJoining] = useState(false);
    const open = () => navigate(`/boards?board=${encodeURIComponent(boardId)}`, { replace: true });

    useEffect(() => {
        if (!uid) return;
        let active = true;
        (async () => {
            // The board opens only to its members, so a refusal means "not yet".
            const board = await getBoard(boardId).catch(() => null);
            if (!active) return;
            if (board) { open(); return; }
            const found = await readInvite(db, boardId, token);
            if (active) setInvite(found);
        })().catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)); });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [uid, boardId, token]);

    const join = async () => {
        if (!uid) return;
        setJoining(true);
        setError('');
        try {
            await joinBoard(db, boardId, token, { id: uid, name });
            open();
        } catch (e: any) {
            // Withdrawn or expired while this page was open.
            if (e?.code === 'permission-denied') setInvite(null);
            else setError(e instanceof Error ? e.message : String(e));
            setJoining(false);
        }
    };

    return (
        <div className="min-h-[70vh] flex items-center justify-center p-4">
            <section className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center space-y-4">
                {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
                {invite === undefined && !error && <p role="status" className="text-sm text-slate-400">{t.loading || 'Загрузка…'}</p>}
                {invite === null && <>
                    <h2 className="text-xl font-bold text-white">{t.joinGoneTitle || 'Ссылка больше не действует'}</h2>
                    <p className="text-sm text-slate-400">{t.joinGoneText || 'Попросите владельца доски прислать новую.'}</p>
                    <button onClick={() => navigate('/boards', { replace: true })} className="w-full py-2.5 rounded-lg border border-slate-700 text-slate-200">
                        {t.joinToBoards || 'К моим доскам'}
                    </button>
                </>}
                {invite && <>
                    <p className="text-sm text-slate-400">
                        {(t.joinInvites || '{name} приглашает вас на доску').replace('{name}', invite.invitedBy)}
                    </p>
                    <h2 className="text-2xl font-bold text-white break-words">{invite.boardName}</h2>
                    <button disabled={joining} onClick={join} className="w-full py-2.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-bold disabled:opacity-50">
                        {t.joinButton || 'Вступить'}
                    </button>
                    <p className="text-xs text-slate-500">{t.joinNote || 'Вы увидите всю переписку доски, а участники увидят ваше имя.'}</p>
                </>}
            </section>
        </div>
    );
};

export default JoinBoard;
