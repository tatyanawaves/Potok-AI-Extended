/** Formulas in ordinary text: where one starts and ends, and what is only a price. Pure. */

export const MAX_MATH = 3000;

/** $$…$$, \[…\], \(…\) and $…$; no groups, to be part of a larger pattern. The rest is decided by `mathOf`. */
export const MATH = String.raw`\$\$[^$]+?\$\$|\\\[[^]+?\\\]|\\\([^]+?\\\)|(?<![\p{L}\p{N}$\\])\$(?![\s$])(?:\\\$|[^$\n])*?(?<![\s\\])\$(?![\p{L}\p{N}$])`;

/** Between single dollars: a sign of mathematics, a lone letter such as $n$ or $f(x)$, or a number. */
const INLINE_MATH = /[\\^_=<>+{}]|^[\p{L}]'*(\([\p{L}\d, ]{1,20}\))?$|^[\p{L}\d]\s*[-*/]\s*[\p{L}\d]$|^[-−]?\d+([.,]\d+)?$/u;

/** The formula in a match of MATH; null when it does not look like one. */
export const mathOf = (source: string): { text: string, display: boolean } | null => {
    const display = source.startsWith('$$') || source.startsWith('\\[');
    const single = !display && source.startsWith('$');
    const text = single ? source.slice(1, -1) : source.slice(2, -2).trim();
    return !text || text.length > MAX_MATH || (single && !INLINE_MATH.test(text)) ? null : { text, display };
};
