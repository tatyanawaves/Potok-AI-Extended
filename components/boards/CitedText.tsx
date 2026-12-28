import React, { useState } from 'react';
import { RichText } from '../RichText';
import { passagesCited } from '../../services/documentAnalysis';
import { citationExists, type KnowledgeDoc } from '../../services/knowledgeCore';

/** A bot's answer whose citations open the cited passage of the board's knowledge base. */

const TEXT = {
    en: { page: 'p.', missing: 'not in the knowledge base', gone: 'There is no such passage in the knowledge base: the document was removed, or the bot named it wrongly.' },
    ru: { page: 'с.', missing: 'нет в базе знаний', gone: 'Такого фрагмента в базе знаний нет: документ удалили или бот указал его неверно.' },
    kk: { page: 'б.', missing: 'білім қорында жоқ', gone: 'Білім қорында мұндай үзінді жоқ: құжат жойылған немесе бот оны қате көрсеткен.' }
};

const CitedText: React.FC<{ boardId: string, text: string, language: string, documents: KnowledgeDoc[] | null }> = ({ boardId, text, language, documents }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const [open, setOpen] = useState<{ label: string, passages: { text: string, page?: number }[] } | null>(null);

    const cite = async (title: string, index: number) => {
        const label = `${title} §${index}`;
        if (open?.label === label) { setOpen(null); return; }
        setOpen({ label, passages: await passagesCited(boardId, title, index).catch(() => []) });
    };

    return (
        <>
            <RichText text={text} onCite={cite} missing={(title, index) => documents && !citationExists(documents, title, index) ? t.missing : null} />
            {open && (
                <blockquote className="mt-2 border-l-2 border-indigo-500/50 pl-3 text-xs text-slate-400">
                    {open.passages.length === 0 && `${open.label}. ${t.gone}`}
                    {open.passages.map((p, i) => (
                        <span key={i} className="block">{open.label}{p.page ? `, ${t.page} ${p.page}` : ''}. {p.text}</span>
                    ))}
                </blockquote>
            )}
        </>
    );
};

export default CitedText;
