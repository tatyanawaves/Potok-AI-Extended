import { strToU8, zipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { readTable } from '../services/labelingCore';
import { tableFromXlsx } from '../services/tableFile';

// The browser's own parser; the rest runs in Node, where fflate knows its arrays.
globalThis.DOMParser = new JSDOM().window.DOMParser as any;

const book = (sheet: string, more: Record<string, string> = {}) => zipSync(Object.fromEntries(Object.entries({
    'xl/workbook.xml': '<workbook xmlns="m" xmlns:r="r"><sheets><sheet name="Скрытый" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Данные" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="p"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst xmlns="m"><si><t>группа</t></si><si><r><t>A, </t></r><r><t>1</t></r><rPh><t>x</t></rPh></si></sst>',
    'xl/styles.xml': '<styleSheet xmlns="m"><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm"/><numFmt numFmtId="165" formatCode="0.0&quot;d&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="m"/>',
    'xl/worksheets/sheet2.xml': `<worksheet xmlns="m"><sheetData>${sheet}</sheetData></worksheet>`, ...more
}).map(([k, v]) => [k, strToU8(v)])));

describe('Excel tables', () => {
    it('reads the first visible sheet: strings, numbers, dates, gaps', async () => {
        const { text, sheet, sheets } = await tableFromXlsx(book(
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>дата</t></is></c><c r="D1" t="str"><f>1</f><v>x</v></c></row><row r="2"/>'
            + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>1.5E-3</v></c><c r="C3" s="1"><v>45292</v></c><c r="D3" s="3"><v>2.5</v></c></row>'
            + '<row r="4"><c r="B4" t="b"><v>1</v></c><c r="C4" s="2"><v>45292.5</v></c><c r="AA4" t="e"><v>#DIV/0!</v></c></row>'));
        expect([sheet, sheets]).toEqual(['Данные', 2]);
        const rows = readTable(text);
        expect(rows.map(r => r.slice(0, 4))).toEqual([['группа', '', 'дата', 'x'], ['A, 1', '0.0015', '2024-01-01', '2.5'], ['', 'TRUE', '2024-01-01 12:00:00', '']]);
        expect(rows[2][26]).toBe('#DIV/0!');
    });

    it('says when it is not a workbook', async () => {
        await expect(tableFromXlsx(strToU8('PK nonsense'))).rejects.toMatchObject({ problem: 'broken' });
        await expect(tableFromXlsx(zipSync({ 'a.txt': strToU8('x') }))).rejects.toMatchObject({ problem: 'broken' });
    });
});
