/**
 * A date in words, in the interface language. Browsers claim to know Kazakh
 * but have no month names for it: Chrome writes "M01 4" for 4 January.
 */
const KK_MONTHS = ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'];

export const dateText = (at: number, language?: string, show: { year?: boolean, time?: boolean } = {}): string => {
    const date = new Date(at);
    if (language === 'kk') {
        const two = (n: number) => String(n).padStart(2, '0');
        return (show.year ? `${date.getFullYear()} жылғы ` : '')
            + `${date.getDate()} ${KK_MONTHS[date.getMonth()]}`
            + (show.time ? `, ${two(date.getHours())}:${two(date.getMinutes())}` : '');
    }
    return date.toLocaleString(language === 'en' ? 'en-GB' : 'ru-RU', {
        day: 'numeric', month: 'long',
        ...(show.year ? { year: 'numeric' } : {}),
        ...(show.time ? { hour: '2-digit', minute: '2-digit' } : {})
    }).replace(/\s*г\.(?=,|\s|$)/, '');
};
