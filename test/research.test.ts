import { describe, expect, it } from 'vitest';
import { parseLibrary, parseRis, skippedIn } from '../services/papersCore';
import { researchBrief, searchResearch } from '../services/researchCore';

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
        // Decisions first, then the latest paper.
        expect(searchResearch('', all).split('- Paper: ')[1]).toContain('Память');
        // Words in another language than the papers find nothing: the latest is shown.
        const missed = searchResearch('quantum', all);
        expect(missed).toContain('Nothing matches in the library (papers: 2) or the decision log (entries: 1). The latest there:\n- Decision');
        expect(missed).toContain('Sleep and memory');
        expect(searchResearch('quantum', { papers: [], decisions: [] })).toBe('Nothing matches in the library (papers: 0) or the decision log (entries: 0).');
    });
    it('briefs a bot on the plan and every title, without withdrawn entries', () => {
        const plan = { ...version(1, 'Проверяем одну гипотезу'), method: 'Блочный бутстрап, порог 0,05' };
        const brief = researchBrief({ papers, decisions: [plan] });
        expect(brief).toContain('method: Блочный бутстрап, порог 0,05');
        expect(brief).toContain('Sleep and memory');
        expect(brief).toContain('no abstract on the board');
        expect(brief.indexOf('DECISION LOG')).toBeLessThan(brief.indexOf('LIBRARY'));
        expect(researchBrief({ papers: [], decisions: [version(1, 'x', true)] })).toBe('');
        const many = Array.from({ length: 50 }, (_, i) => ({ title: `T${i}.`, authors: [], note: '', abstract: 'a'.repeat(2000), createdAt: i })) as any;
        const long = researchBrief({ papers: many, decisions: Array.from({ length: 9 }, (_, i) => ({ ...version(1, 'd'.repeat(3000)), entry: `e${i}` })) });
        expect(long).toContain('T49.');
        expect(long).toContain('T20.');
        expect(long).not.toContain('T19.');
        expect(long).toContain('not all of it');
        expect(long.length).toBeLessThan(12000);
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
