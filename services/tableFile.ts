import { csvOf, decodeText } from './labelingCore';

/**
 * A table out of a file: CSV and TSV as they are, an Excel workbook (.xlsx) as
 * the CSV of its first sheet, with the values Excel last worked out. Read here
 * in the browser; nothing is sent anywhere.
 */

/** `xls`: the old binary format; `broken`: not a workbook, or too large unpacked. */
export class TableFileError extends Error {
    constructor(public problem: 'xls' | 'broken') { super(problem); }
}
const MAX_UNPACKED = 60 * 1024 * 1024;

const DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);
const isDate = (id: number, code = ''): boolean =>
    DATE_FORMATS.has(id) || /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''));

/** Excel counts days from 1900, or from 1904 in some workbooks. */
const dateOf = (serial: number, from1904: boolean): string => {
    const at = new Date(Math.round((serial + (from1904 ? 1462 : 0) - 25569) * 86400) * 1000);
    if (Number.isNaN(at.getTime())) return String(serial);
    const text = at.toISOString();
    return serial % 1 ? text.slice(0, 19).replace('T', ' ') : text.slice(0, 10);
};

export const tableFromXlsx = async (bytes: Uint8Array): Promise<{ text: string, sheet: string, sheets: number }> => {
    const { unzipSync, strFromU8 } = await import('fflate');
    let files: Record<string, Uint8Array>;
    let unpacked = 0;
    try {
        files = unzipSync(bytes, { filter: f => {
            if (!/^xl\/(workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(f.name)) return false;
            if ((unpacked += f.originalSize) > MAX_UNPACKED) throw new TableFileError('broken');
            return true;
        } });
    } catch { throw new TableFileError('broken'); }
    const xml = (name: string) => {
        const file = files[name];
        return file && new DOMParser().parseFromString(strFromU8(file), 'application/xml');
    };
    // By local name: some programs put a prefix on every element.
    const all = (node: Document | Element | undefined, name: string): Element[] => node ? [...node.getElementsByTagNameNS('*', name)] : [];

    const book = xml('xl/workbook.xml');
    const sheets = all(book, 'sheet');
    const first = sheets.find(s => !/hidden/i.test(s.getAttribute('state') ?? '')) ?? sheets[0];
    const id = first && [...first.attributes].find(a => a.localName === 'id' && a.name !== 'id')?.value;
    const target = all(xml('xl/_rels/workbook.xml.rels'), 'Relationship').find(r => r.getAttribute('Id') === id)?.getAttribute('Target') ?? '';
    const sheet = xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!first || !sheet) throw new TableFileError('broken');

    // Furigana (rPh) is not part of the text.
    const textOf = (node: Element) => all(node, 't').filter(t => t.parentElement?.localName !== 'rPh').map(t => t.textContent ?? '').join('');
    const strings = all(xml('xl/sharedStrings.xml'), 'si').map(textOf);
    const styles = xml('xl/styles.xml');
    const codes = new Map(all(styles, 'numFmt').map(f => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']));
    const dates = all(all(styles, 'cellXfs')[0], 'xf').map(x => { const n = Number(x.getAttribute('numFmtId')); return isDate(n, codes.get(n)); });
    const from1904 = /^(1|true)$/.test(all(book, 'workbookPr')[0]?.getAttribute('date1904') ?? '');

    const rows = all(sheet, 'row').map(row => {
        const cells: string[] = [];
        for (const c of all(row, 'c')) {
            const letters = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
            const at = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : cells.length;
            const value = all(c, 'v')[0]?.textContent ?? '', type = c.getAttribute('t') ?? 'n';
            while (cells.length < at) cells.push('');
            cells[at] = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? textOf(c)
                : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : type !== 'n' || !value ? value
                    : dates[Number(c.getAttribute('s') ?? 0)] ? dateOf(Number(value), from1904) : String(Number(value));
        }
        return cells;
    }).filter(row => row.some(cell => cell.trim()));
    const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
    return {
        text: rows.length ? csvOf(rows.map(row => Array.from({ length: width }, (_, i) => row[i] ?? ''))) : '',
        sheet: first.getAttribute('name') ?? '', sheets: sheets.length
    };
};

export const readTableFile = async (file: File): Promise<{ text: string, name: string }> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const starts = (...magic: number[]) => magic.every((b, i) => bytes[i] === b);
    if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new TableFileError('xls');
    if (!starts(0x50, 0x4b)) return { text: decodeText(bytes.buffer as ArrayBuffer).replace(/^\ufeff/, ''), name: file.name };
    const { text, sheet, sheets } = await tableFromXlsx(bytes);
    // Which sheet it was matters only when there was a choice.
    return { text, name: sheets > 1 ? `${file.name} · ${sheet}` : file.name };
};
