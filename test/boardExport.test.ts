import { describe, expect, it } from 'vitest';
import { archiveTexts, safeName, uniqueNames, type BoardArchive } from '../services/boardExportCore';

const archive = (): BoardArchive => ({
    board: { id: 'b', name: 'Лаб', description: '', ownerId: 'o', memberIds: ['o'], createdAt: 1,
        members: [{ id: 'bot', name: 'Bot', type: 'bot', role: 'member', addedAt: 1, toolServerUrl: 'https://t/?key=SECRET', toolServerUrls: ['https://u/SECRET'] }] } as any,
    channels: [
        { channel: { id: 'c1', name: 'a/b' } as any, summary: null, messages: [
            { id: 'm', authorName: 'Аня', content: 'Привет', timestamp: 1_700_000_000_000, attachments: [{ key: 'k1', name: 'x.pdf' }, { key: 'k2', name: 'y.pdf' }] } as any] },
        { channel: { id: 'c2', name: 'a b' } as any, summary: null, messages: [] }
    ],
    notes: [{ text: 'факт', author: 'Bot', createdAt: 1, embedding: 'VECTOR' }],
    knowledge: [{ id: 'd', title: 'Статья' } as any],
    passages: [{ docId: 'd', index: 2, page: 5, text: 'второй' }, { docId: 'd', index: 1, page: 4, text: 'первый' }] as any,
    analyses: [{ title: 'Статья', summary: 'о чём', model: 'm', createdAt: 1, findings: [{ kind: 'result', text: 'вывод', refs: [2], quote: 'второй', page: 5 }] } as any],
    papers: [{ title: 'Deep learning', authors: ['LeCun, Yann'], year: 2015 } as any], tasks: [], schedules: [],
    calcData: [{ id: 'e_h', text: 'x\n1' }],
    calculations: [1, 2].map(version => ({ entry: 'e', version, title: 'Среднее', stated: '1', formula: 'mean(x)', note: '', dataId: 'h', dataName: '', chart: version === 2 ? '{"kind":"histogram","x":"x"}' : undefined, result: 1, engine: 1, by: 'u', byName: 'Аня', at: version, checks: version === 2 ? { v: { name: 'Боб', at: 1, result: 1 } } : {} })),
    labelings: [{ set: { id: 's', title: 'Тон', categories: ['да', 'нет'], raters: ['u', 'v'], raterNames: ['Аня', 'Боб'] } as any, items: ['a, b', 'c'], labels: { u: [0, 1], v: [0, 0], final: { 1: 1 } } }],
    decisions: [1, 2].map(version => ({ entry: 'e', version, decision: `решение ${version}`, reason: '', hypothesis: '', method: '', withdrawn: version === 2, source: null, by: 'u', byName: 'Аня', at: version }))
});

describe('board archive', () => {
    it('holds readable text and data, without vectors or tool server addresses', () => {
        const files = archiveTexts(archive(), new Map([['k1', 'files/x.pdf']]), ['y.pdf'], 0);
        expect(files['channels/a b.md']).toContain('**Аня** · 2023-11-14 22:13 UTC\nПривет\n📎 x.pdf → files/x.pdf\n📎 y.pdf');
        // Two channels whose names come out the same both survive.
        expect(files['channels/a b (2).md']).toBeDefined();
        expect(files['knowledge/Статья.md']).toMatch(/§1, p\. 4\nпервый[^]*§2, p\. 5\nвторой/);
        expect(files['analyses/Статья.md']).toContain('«второй», p. 5');
        expect(JSON.parse(files['data/about.json'])).toMatchObject({ messages: 1, files: 1, filesNotIncluded: ['y.pdf'] });
        expect(files['decisions.md']).toMatch(/## v2 .* withdrawn\n\n\*\*decision:\*\* решение 2\n\n### v1 /);
        expect(files['labelings/Тон.csv']).toBe('\ufeffn,text,Аня,Боб,final\r\n1,"a, b",да,да,да\r\n2,c,нет,да,нет\r\n');
        const review = archive();
        review.labelings = [{
            set: { id: 'r', title: 'Обзор', categories: ['да', 'нет текста', 'нет'], raters: ['u', 'v'], raterNames: ['Аня', 'Боб'], screen: { stage: 2 } } as any,
            items: [{ title: 'P', authors: [] }, { title: 'Q', authors: [] }], labels: { u: [0, 0], v: [0, 2], final: { 1: 2 } },
            extraction: { columns: [{ id: 'x', name: 'Выборка' }], rows: { r0: { cells: { x: { text: '40', where: 'с. 2' } }, by: 'u', byName: 'Аня', at: 1 } } }
        }];
        expect(archiveTexts(review, new Map(), [], 0)['reviews/Обзор - data.csv']).toBe('\ufeffn,title,authors,year,doi,Выборка,Выборка (where)\r\n1,P,,,,40,с. 2\r\n');
        // The same table in two versions is put in once.
        expect(files['calculations/Среднее - v1.csv']).toBe('\ufeffx\n1');
        expect(files['calculations/Среднее - v2.csv']).toBeUndefined();
        expect(files['calculations/Среднее - v2.svg']).toMatch(/^<svg /);
        expect(files['calculations/Среднее - v1.svg']).toBeUndefined();
        expect(files['calculations.md']).toContain('chart: calculations/Среднее - v2.svg');
        expect(files['calculations.md']).toMatch(/## Среднее\n\nv2 [^]*`mean\(x\)` = 1\n\nstated: 1\n\ndata: calculations\/Среднее - v1.csv[^]*repeated by Боб[^]*### Среднее\n\nv1 /);
        expect(files['papers.bib']).toContain('@article{LeCun2015');
        expect(Object.values(files).join()).not.toMatch(/SECRET|VECTOR/);
    });

    it('never lets a name leave its folder', () => {
        expect(safeName('../../etc/passwd')).toBe('etc passwd');
        expect(safeName('..')).toBe('file');
        expect(safeName('C:\\a\u0000b')).toBe('C a b');
        const unique = uniqueNames();
        expect([unique('f/', 'A.txt'), unique('f/', 'a.txt'), unique('f/', 'a.txt')]).toEqual(['f/A.txt', 'f/a (2).txt', 'f/a (3).txt']);
    });
});
