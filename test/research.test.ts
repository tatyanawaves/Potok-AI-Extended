import { describe, expect, it } from 'vitest';
import { parseLibrary, parseRis, skippedIn } from '../services/papersCore';
import { searchResearch } from '../services/researchCore';

describe('what bots find in the library and decisions', () => {
    const papers = [
        { title: 'Sleep and memory', authors: ['Smith, J'], year: 2020, doi: '10.1/a', note: 'Сильная выборка', createdAt: 1 },
        { title: 'Память у взрослых', authors: [], note: '', createdAt: 2 }] as any;
    const version = (version: number, decision: string, withdrawn = false) => ({ entry: 'e', version, decision, reason: 'мало данных', hypothesis: '', method: '', withdrawn, source: null, by: 'u', byName: 'Аня', at: 1e12 + version });
    it('finds by the beginnings of words, the latest version only', () => {
        const all = { papers, decisions: [version(1, 'Берём старый опросник'), version(2, 'Берём новый опросник', true)] };
        expect(searchResearch('взрослые', all)).toBe('- Paper: Память у взрослых ()');
        expect(searchResearch('memory', all)).toContain("10.1/a\n  The team's note: Сильная выборка");
        const decided = searchResearch('какие опросники', all);
        expect(decided).toContain('(WITHDRAWN), version 2');
        expect(decided).toContain('reason: мало данных');
        expect(decided).not.toContain('старый');
        expect(searchResearch('', all).split('\n')[0]).toContain('Память');
        expect(searchResearch('quantum', all)).toBe('Nothing matches in the library (papers: 2) or the decision log (entries: 1).');
    });
});

describe('exports as programs write them', () => {
    it('reads tables, Embase names, and says what had no title', () => {
        const embase = 'Title,Original Title,Author Names,Source,Abstract\n"Cysts: role",,"Liu R., Adler D.G.","Endoscopic Ultrasound (2014) 3:3 (152-160). Date of Publication: 2014","Text, more"\n,,X,,\n';
        expect(parseLibrary(embase)).toEqual([{ title: 'Cysts: role', authors: ['Liu, R.', 'Adler, D.G.'], year: 2014, venue: 'Endoscopic Ultrasound', abstract: 'Text, more' }]);
        expect(skippedIn(embase, parseLibrary(embase))).toBe(1);
        expect(parseLibrary('Key,Publication Year,Author,Title,DOI\nK,2020,"Smith, John",One,10.1000/x\n')[0]).toMatchObject({ authors: ['Smith, John'], doi: '10.1000/x', year: 2020 });
        expect(parseLibrary('name,value\na,1')).toEqual([]);
        const ris = 'TY  - JOUR\nTI  - One\nAU  - van de Schoot, R\nER  - \nTY  - GEN\nN1  - x\nER  - \nTY  - JOUR\nTI  - Last\nAU  - Müller-Lüdenscheidt K.-H.\n';
        const found = parseRis(ris);
        expect(found.map(p => [p.title, p.authors[0]])).toEqual([['One', 'van de Schoot, R'], ['Last', 'Müller-Lüdenscheidt, K.-H.']]);
        expect(skippedIn(ris, found)).toBe(1);
    });
});
