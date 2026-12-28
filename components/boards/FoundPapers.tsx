import React, { useState } from 'react';
import type { FoundPaper } from '../../services/paperWatchCore';
import { addOnePaper } from '../../services/papers';

/** Papers a watch or a test search found: each opens at its source and goes to the board's library. */

const TEXT = {
    en: { add: 'To the library', added: 'In the library', already: 'Already in the library', full: 'The library is full', failed: 'It did not work' },
    ru: { add: 'В библиотеку', added: 'В библиотеке', already: 'Уже в библиотеке', full: 'Библиотека заполнена', failed: 'Не получилось' },
    kk: { add: 'Кітапханаға', added: 'Кітапханада', already: 'Кітапханада бұрыннан бар', full: 'Кітапхана толды', failed: 'Орындалмады' }
};
const LABEL = { arxiv: 'arXiv', crossref: 'Crossref' };

const Row: React.FC<{ boardId: string, paper: FoundPaper, language: string, userName: string }> = ({ boardId, paper, language, userName }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    const [state, setState] = useState<'' | 'busy' | 'added' | 'already' | 'full' | 'failed'>('');
    // The address is made here from the DOI: a message's own link could be any.
    const link = paper.doi ? `https://doi.org/${encodeURI(paper.doi)}` : /^https?:\/\//.test(paper.url ?? '') ? paper.url : undefined;
    const add = async () => {
        setState('busy');
        try { setState(await addOnePaper(boardId, paper, userName)); }
        catch (error) { console.error('[Papers] Could not add:', error); setState('failed'); }
    };
    return (
        <li className="border border-slate-800 rounded-xl p-3">
            {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm text-slate-100 hover:underline break-words">{paper.title}</a>
                : <span className="text-sm text-slate-100 break-words">{paper.title}</span>}
            <p className="text-xs text-slate-400 break-words">
                {[paper.authors.slice(0, 3).map(a => a.split(',')[0]).join(', '), paper.venue !== LABEL[paper.source] && paper.venue, paper.year, LABEL[paper.source]].filter(Boolean).join(' · ')}
            </p>
            {paper.abstract && <details className="text-xs text-slate-400 mt-1"><summary className="cursor-pointer truncate">{paper.abstract}</summary><p className="mt-1 break-words">{paper.abstract}</p></details>}
            <div className="mt-1.5 text-xs" role="status">
                {state === '' || state === 'failed' || state === 'busy'
                    ? <button onClick={add} disabled={state === 'busy'} className="text-indigo-300 hover:underline disabled:opacity-40">{t.add}</button>
                    : <span className="text-emerald-300">{t[state]}</span>}
                {state === 'failed' && <span className="ml-3 text-rose-300">{t.failed}</span>}
            </div>
        </li>
    );
};

const FoundPapers: React.FC<{ boardId: string, papers: FoundPaper[], language: string, userName: string }> = ({ papers, ...rest }) => (
    <ul className="space-y-2 mt-2 whitespace-normal">
        {papers.map((p, i) => <Row key={p.doi ?? i} paper={p} {...rest} />)}
    </ul>
);

export default FoundPapers;
