import { describe, expect, it } from 'vitest';
import { cleanPaper, doiOf, fromCsl, fromDataCite, identityOf, parseLibrary, samePaper, toBibtex, withoutDuplicates } from '../services/papersCore';

describe('papers', () => {
    it('finds the DOI in what people paste', () => {
        expect(doiOf('https://doi.org/10.1038/Nature14539')).toBe('10.1038/nature14539');
        expect(doiOf('(см. doi:10.1000/xyz123).')).toBe('10.1000/xyz123');
        expect(doiOf('10.1016/S0140-6736(05)67889-0')).toBe('10.1016/s0140-6736(05)67889-0');
        expect(doiOf('https://doi.org/10.1002%2Fabc.1?utm=1')).toBe('10.1002/abc.1');
        expect(doiOf('https://arxiv.org/pdf/1706.03762v5')).toBe('10.48550/arxiv.1706.03762');
        expect(doiOf('arXiv:hep-th/9901001')).toBe('10.48550/arxiv.hep-th/9901001');
        expect(doiOf('100% верно')).toBeNull();
        expect(doiOf('Обычное название 2020')).toBeNull();
    });

    it('reads BibTeX: nesting, accents, names, strings, comments', () => {
        const [a, b, c] = parseLibrary(String.raw`% note
@comment{ignored = {x}}
@string{nat = "Nature"}
@article{one, title = {The {DNA} of \"{O}zg{\"u}r \& Co}, author = {Garc{\'\i}a, Jos{\'e} and Ludwig van Beethoven and {World Health Organization}},
  journal = nat # " Reviews", year = 2019, doi = {10.1000/AB_1}, url = "https://ex.org/~me/a--b"}
@inproceedings(two, title = "Вторая статья", author = "Иванова, Анна", date = {2021-05-01}, booktitle = {Труды}, archivePrefix = {arXiv}, eprint = {2101.00001})
@misc{three, title={No year}}`);
        expect(a).toEqual({ title: 'The DNA of Özgür & Co', authors: ['García, José', 'van Beethoven, Ludwig', 'World Health Organization'],
            venue: 'Nature Reviews', year: 2019, doi: '10.1000/ab_1', url: 'https://ex.org/~me/a--b' });
        expect(b).toMatchObject({ title: 'Вторая статья', authors: ['Иванова, Анна'], year: 2021, venue: 'Труды', doi: '10.48550/arxiv.2101.00001' });
        expect(c).toEqual({ title: 'No year', authors: [] });
    });

    it('reads RIS and CSL JSON', () => {
        expect(parseLibrary('TY  - JOUR\r\nTI  - Long\r\n  title\r\nAU  - Li, W.\r\nAU  - Kim, J.\r\nPY  - 2020/03/01\r\nJO  - Cell\r\nDO  - 10.1/bad\r\nER  - \r\n'))
            .toEqual([{ title: 'Long title', authors: ['Li, W.', 'Kim, J.'], year: 2020, venue: 'Cell' }]);
        expect(parseLibrary('[{"title":"A","author":[{"family":"Li","given":"W"},{"literal":"WHO"}],"issued":{"date-parts":[["2018"]]},"DOI":"10.1000/A"}]'))
            .toEqual([{ title: 'A', authors: ['Li, W', 'WHO'], year: 2018, doi: '10.1000/a' }]);
        expect(parseLibrary('just text')).toEqual([]);
        expect(parseLibrary('{broken')).toEqual([]);
        expect(parseLibrary('@article{x, title = {never closed')).toHaveLength(1);
    });

    it('reads the registries and keeps out markup and odd links', () => {
        expect(fromCsl({ title: ['<i>In vivo</i> study'], URL: 'javascript:alert(1)', abstract: '<jats:p>Text</jats:p>' }))
            .toEqual({ title: 'In vivo study', authors: [], abstract: 'Text' });
        expect(fromDataCite({ titles: [{ title: 'T' }], creators: [{ name: 'V, A' }], publicationYear: 2017, publisher: 'arXiv', doi: '10.48550/arXiv.1' }))
            .toMatchObject({ authors: ['V, A'], year: 2017, venue: 'arXiv' });
        expect(fromCsl(undefined)).toBeNull();
        expect(cleanPaper({ title: '  ' })).toBeNull();
    });

    it('tells duplicates, also inside one file', () => {
        const p = (title: string, extra = {}) => ({ title, authors: [], ...extra });
        expect(samePaper(p('Deep Learning.'), p('deep  learning', { year: 2015 }))).toBe(true);
        expect(samePaper(p('Editorial', { year: 2015 }), p('Editorial', { year: 2016 }))).toBe(false);
        // A preprint and the published paper are two records with one title.
        expect(samePaper(p('A', { doi: '10.1/a' }), p('A', { doi: '10.1/b' }))).toBe(false);
        expect(withoutDuplicates([p('A'), p('a!'), p('B')], [p('b')])).toEqual({ fresh: [p('A')], duplicates: 2 });
        expect(identityOf(p('Привет, мир'))).toBe(identityOf(p('привет мир')));
    });

    it('writes BibTeX that it reads back the same', () => {
        const papers = [
            { title: 'Cost & effect: 50% of_all', authors: ['García, José', 'WHO Group'], year: 2019, venue: 'J', doi: '10.1000/a_b', url: 'https://ex.org/~a--b' },
            { title: 'Another', authors: ['García, Ana'], year: 2019 }
        ];
        expect(parseLibrary(toBibtex(papers))).toEqual(papers);
        expect(new Set(toBibtex(papers).match(/@article\{[^,]+/g)).size).toBe(2);
    });
});
