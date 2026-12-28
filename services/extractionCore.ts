import { csvOf } from './labelingCore';
import type { PaperData } from './papersCore';

/**
 * What a team writes out of the papers its review included: one row per
 * paper, columns of the team's own, and for each value where in the paper it
 * stands, so that another person can check it. Pure; storage is in ./extraction.
 */

export interface Column { id: string; name: string }
export interface Cell { text: string; where: string }
export interface Row { cells: Record<string, Cell>; by: string; byName: string; at: number }

export const MAX_COLUMNS = 20;
export const MAX_COLUMN_NAME = 60;
export const MAX_CELL = 2000;
export const MAX_WHERE = 100;

/** Rows are named by the paper's place in the stage, which never changes. */
export const rowId = (index: number): string => `r${index}`;

/** One row per included paper; after each value, where it stands. */
export const extractionCsv = (columns: Column[], papers: PaperData[], included: number[], rows: Record<string, Row>): string =>
    csvOf([['n', 'title', 'authors', 'year', 'doi', ...columns.flatMap(c => [c.name, `${c.name} (where)`])], ...included.map((i, n) => {
        const p = papers[i], cells = rows[rowId(i)]?.cells ?? {};
        return [n + 1, p.title, p.authors.join('; '), p.year ?? '', p.doi ?? '', ...columns.flatMap(c => [cells[c.id]?.text ?? '', cells[c.id]?.where ?? ''])];
    })]);
