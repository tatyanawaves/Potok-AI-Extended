/**
 * The JSON object in a model's answer, or null. Models put real line breaks
 * and LaTeX backslashes inside strings, which JSON forbids; a finished report
 * was thrown away for that and scored 0%.
 */
export const parseLoose = <T = any>(text: string | null | undefined): T | null => {
    if (!text) return null;
    // The whole text second: an answer may hold a code block of its own.
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1];
    for (const candidate of [fenced, text]) {
        const object = candidate?.match(/\{[\s\S]*\}/)?.[0];
        if (!object) continue;
        for (const version of [object, mended(object)]) {
            try { return JSON.parse(version) as T; } catch { /* try the next */ }
        }
    }
    return null;
};

const ESCAPES: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/** Escapes, inside strings only, what JSON does not allow there. */
const mended = (json: string): string =>
    json.replace(/"(?:[^"\\]|\\[\s\S])*"/g, string => string
        .replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])|\\/g, (whole, known) => known ? whole : '\\\\')
        .replace(/[\n\r\t]/g, c => ESCAPES[c]));
