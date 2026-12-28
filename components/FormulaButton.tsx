import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_MATH, mathOf } from '../services/mathText';
import { typeset, useKatex } from './MathText';
import { Hint } from './Learning';

/** "ƒx" beside a text field: write a formula with signs to press, see it, put it where the cursor was. */

const TEXT = {
    en: {
        button: 'Insert a formula', heading: 'Formula', close: 'Close', field: 'Formula in LaTeX', signs: 'Signs', ready: 'Ready-made', preview: 'How it will look', empty: 'Press a sign or start typing.',
        own: 'On a line of its own', insert: 'Insert', cancel: 'Cancel', problem: 'The formula is not finished or has a mistake', long: 'The formula does not fit in this field.', loading: 'Loading…', dollar: 'Leave out the $ signs: they are added for you.',
        names: { mean: 'Mean', sd: 'Standard deviation', ci: '95% interval', t: 't-test', chi: 'Chi-square', r: 'Correlation', line: 'Regression', p: 'p-value' }
    },
    ru: {
        button: 'Вставить формулу', heading: 'Формула', close: 'Закрыть', field: 'Формула в LaTeX', signs: 'Знаки', ready: 'Готовые', preview: 'Как будет выглядеть', empty: 'Нажмите знак или начните писать.',
        own: 'На отдельной строке', insert: 'Вставить', cancel: 'Отмена', problem: 'Формула не закончена или в ней ошибка', long: 'Формула не помещается в это поле.', loading: 'Загружаю…', dollar: 'Знаки $ не нужны: они добавятся сами.',
        names: { mean: 'Среднее', sd: 'Стандартное отклонение', ci: '95% интервал', t: 't-критерий', chi: 'Хи-квадрат', r: 'Корреляция', line: 'Регрессия', p: 'p-значение' }
    },
    kk: {
        button: 'Формула қою', heading: 'Формула', close: 'Жабу', field: 'LaTeX түріндегі формула', signs: 'Таңбалар', ready: 'Дайын үлгілер', preview: 'Қалай көрінеді', empty: 'Таңбаны басыңыз немесе жаза бастаңыз.',
        own: 'Бөлек жолда', insert: 'Қою', cancel: 'Бас тарту', problem: 'Формула аяқталмаған немесе қатесі бар', long: 'Формула бұл өріске сыймайды.', loading: 'Жүктеліп жатыр…', dollar: '$ таңбасы керек емес: ол өзі қосылады.',
        names: { mean: 'Орташа мән', sd: 'Стандартты ауытқу', ci: '95% аралық', t: 't-критерий', chi: 'Хи-квадрат', r: 'Корреляция', line: 'Регрессия', p: 'p-мәні' }
    }
};

/** What a press puts in: before, a part to type over, after. */
type Sign = [label: string, before: string, middle?: string, after?: string];
const SIGNS: Sign[] = [
    ['a⁄b', '\\frac{', 'a', '}{b}'], ['x²', '^{', '2', '}'], ['x₁', '_{', '1', '}'], ['√', '\\sqrt{', 'x', '}'], ['x̄', '\\bar{', 'x', '}'], ['x̂', '\\hat{', 'x', '}'],
    ['Σ', '\\sum_{i=1}^{n} '], ['∫', '\\int_{', 'a', '}^{b} '], ['( )', '\\left(', 'x', '\\right)'], ['abc', '\\text{', 'abc', '}'],
    ['±', '\\pm '], ['×', '\\times '], ['·', '\\cdot '], ['≤', '\\le '], ['≥', '\\ge '], ['≠', '\\ne '], ['≈', '\\approx '], ['→', '\\to '], ['∞', '\\infty '], ['∈', '\\in '],
    ['α', '\\alpha '], ['β', '\\beta '], ['γ', '\\gamma '], ['δ', '\\delta '], ['Δ', '\\Delta '], ['ε', '\\varepsilon '], ['λ', '\\lambda '], ['μ', '\\mu '], ['π', '\\pi '], ['ρ', '\\rho '], ['σ', '\\sigma '], ['χ', '\\chi '], ['ω', '\\omega ']
];
const READY: [keyof typeof TEXT.ru.names, string][] = [
    ['mean', '\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i'], ['sd', 's = \\sqrt{\\frac{\\sum_{i=1}^{n}(x_i - \\bar{x})^2}{n - 1}}'],
    ['ci', '\\bar{x} \\pm t_{0.975,\\,n-1}\\frac{s}{\\sqrt{n}}'], ['t', 't = \\frac{\\bar{x}_1 - \\bar{x}_2}{\\sqrt{\\frac{s_1^2}{n_1} + \\frac{s_2^2}{n_2}}}'],
    ['chi', '\\chi^2 = \\sum \\frac{(O - E)^2}{E}'], ['r', 'r = \\frac{\\sum (x_i - \\bar{x})(y_i - \\bar{y})}{\\sqrt{\\sum (x_i - \\bar{x})^2 \\sum (y_i - \\bar{y})^2}}'],
    ['line', 'y = \\beta_0 + \\beta_1 x + \\varepsilon'], ['p', 'p < 0.05']
];

interface Props {
    /** The id of the text field the formula goes to. */
    fieldId: string;
    value: string;
    onChange: (value: string) => void;
    maxLength?: number;
    disabled?: boolean;
    language?: string;
    className?: string;
}

const chip = 'min-w-[2.5rem] px-2 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800';

const FormulaDialog: React.FC<Props & { start: number, end: number, onClose: (caret?: number) => void }> = ({ value, onChange, maxLength, language, start, end, onClose }) => {
    const t = TEXT[language as keyof typeof TEXT] ?? TEXT.ru;
    // A formula selected in the text is taken up again.
    const [again] = useState(() => { const s = value.slice(start, end).trim(); return s ? mathOf(s) : null; });
    const [tex, setTex] = useState(again?.text ?? '');
    const [own, setOwn] = useState(again?.display ?? false);
    const area = useRef<HTMLTextAreaElement>(null);
    const select = useRef<[number, number] | null>(null);
    const engine = useKatex();
    const clean = tex.trim();
    const shown = engine && clean ? typeset(engine, clean, own) : null;

    useEffect(() => { area.current?.focus(); }, []);
    useEffect(() => {
        if (!select.current) return;
        area.current?.focus();
        area.current?.setSelectionRange(...select.current);
        select.current = null;
    }, [tex]);

    const put = ([, before, middle = '', after = '']: Sign) => {
        const from = area.current?.selectionStart ?? tex.length, to = area.current?.selectionEnd ?? from;
        const inside = middle ? tex.slice(from, to) || middle : '';
        select.current = [from + before.length, from + before.length + inside.length];
        setTex(tex.slice(0, from) + before + inside + after + tex.slice(to));
    };

    const [head, tail] = [value.slice(0, start), value.slice(end)];
    // One line for $…$, and a form that is read as mathematics whatever stands in it.
    const line = clean.replace(/\s*\n\s*/g, ' ');
    const written = own ? `$$${clean}$$` : mathOf(`$${line}$`) ? `$${line}$` : `\\(${line}\\)`;
    const lead = !head || /\s$/.test(head) || (!own && /[([«"]$/.test(head)) ? '' : own ? '\n' : ' ';
    const trail = own ? (tail && !tail.startsWith('\n') ? '\n' : '') : /^[\p{L}\p{N}$]/u.test(tail) ? ' ' : '';
    const next = head + lead + written + trail + tail;
    const dollar = /(?<!\\)\$/.test(clean), long = Boolean(maxLength && next.length > maxLength);
    const ready = Boolean(shown?.html) && !dollar && !long;
    const insert = () => {
        if (!ready) return;
        onChange(next);
        onClose((head + lead + written).length);
    };

    return createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-label={t.heading}
            onKeyDown={e => {
                e.stopPropagation();
                if (e.key === 'Escape') onClose();
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); insert(); }
            }}>
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-xl w-full max-h-[92dvh] overflow-y-auto p-4 space-y-3 text-sm text-slate-300">
                <div className="flex items-start gap-3">
                    <h3 className="flex-1 text-base font-bold text-white">{t.heading} <Hint id="formulas" /></h3>
                    <button type="button" onClick={() => onClose()} className="text-slate-400 hover:text-white" aria-label={t.close}>✕</button>
                </div>
                <div role="group" aria-label={t.signs} className="flex flex-wrap gap-1.5">
                    {SIGNS.map(sign => <button type="button" key={sign[0]} onClick={() => put(sign)} title={sign.slice(1).join('')} className={chip}>{sign[0]}</button>)}
                </div>
                <div role="group" aria-label={t.ready} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-500">{t.ready}:</span>
                    {READY.map(([name, text]) => <button type="button" key={name} onClick={() => put(['', text])} className={chip}>{t.names[name]}</button>)}
                </div>
                <label className="block text-xs">{t.field}
                    <textarea ref={area} value={tex} onChange={e => setTex(e.target.value)} maxLength={MAX_MATH} rows={3} spellCheck={false} placeholder="\frac{a}{b}"
                        className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm font-mono text-slate-200 placeholder:text-slate-600" />
                </label>
                <div className="border border-slate-700 rounded-lg p-3">
                    <p className="text-xs text-slate-500 mb-1">{t.preview}</p>
                    <div className="min-h-[3rem] overflow-x-auto overflow-y-hidden text-slate-100 text-base py-1">
                        {!clean ? <span className="text-xs text-slate-500">{t.empty}</span> : !shown ? <span className="text-xs text-slate-500">{t.loading}</span>
                            : shown.html ? <span dangerouslySetInnerHTML={{ __html: shown.html }} /> : null}
                    </div>
                    <p role="status" className="text-xs text-amber-300 break-words">{dollar ? t.dollar : shown?.problem ? `${t.problem}: ${shown.problem}` : long ? t.long : ''}</p>
                </div>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={own} onChange={e => setOwn(e.target.checked)} />{t.own}</label>
                <div className="flex gap-2">
                    <button type="button" onClick={insert} disabled={!ready} className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-500 disabled:opacity-40">{t.insert}</button>
                    <button type="button" onClick={() => onClose()} className="px-3 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800">{t.cancel}</button>
                </div>
            </div>
        </div>,
        document.body
    );
};

const FormulaButton: React.FC<Props> = props => {
    const [at, setAt] = useState<{ start: number, end: number } | null>(null);
    const t = TEXT[props.language as keyof typeof TEXT] ?? TEXT.ru;
    const field = () => document.getElementById(props.fieldId) as HTMLTextAreaElement | null;
    const caret = useRef<number | undefined>(undefined);
    useEffect(() => {
        // After the new text is in the field, or the cursor would jump to its end.
        if (at || caret.current === undefined) return;
        const place = caret.current;
        caret.current = undefined;
        field()?.focus();
        field()?.setSelectionRange(place, place);
    }, [at]);
    return (
        <>
            <button type="button" disabled={props.disabled} title={t.button} aria-label={t.button}
                onClick={() => { const f = field(); setAt({ start: f?.selectionStart ?? props.value.length, end: f?.selectionEnd ?? props.value.length }); }}
                className={props.className ?? 'px-2 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-cyan-400 hover:border-cyan-500/40 disabled:opacity-40'}>
                <i className="font-serif">ƒx</i>
            </button>
            {at && <FormulaDialog {...props} {...at} onClose={place => { caret.current = place ?? at.end; setAt(null); }} />}
        </>
    );
};

export default FormulaButton;
