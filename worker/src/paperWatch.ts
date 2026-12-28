import { tell } from './messages';
/**
 * Looks for new papers in arXiv and Crossref (services/paperWatchCore):
 * for the board's watches, run by ./schedules, and
 *
 *   POST /papers/search { query, sources }   what the last month would have given
 */

import {
    arxivUrl, cleanWatch, crossrefUrl, forMessage, fromArxiv, fromCrossref, newPapers,
    type FoundPaper, type WatchSource, type WatchSpec
} from '../../services/paperWatchCore';
import { FirestoreRest, hasPro } from './firestoreRest';
import { firestoreConfig, fixedToken, type TaskEnv } from './agentTasks';

type Json = (body: unknown, status: number) => Response;

const ask = async (source: WatchSource, query: string, from: number, at: number): Promise<FoundPaper[]> => {
    const response = await fetch(source === 'arxiv' ? arxivUrl(query, from, at) : crossrefUrl(query, from), {
        headers: { 'User-Agent': 'paper-watch/1.0' }, signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return source === 'arxiv' ? fromArxiv(await response.text()) : fromCrossref(await response.json(), query);
};

/** Each source's papers, and the names of those that did not answer. */
export const searchPapers = async (watch: WatchSpec, from: number, at: number): Promise<{ found: FoundPaper[][], failed: WatchSource[] }> => {
    const failed: WatchSource[] = [];
    const found = await Promise.all(watch.sources.map(source => ask(source, watch.query, from, at).catch(error => {
        console.warn('[paperWatch]', source, String(error));
        failed.push(source);
        return [];
    })));
    return { found, failed };
};

export const handlePaperSearch = async (request: Request, env: TaskEnv, uid: string, idToken: string, json: Json): Promise<Response> => {
    const watch = cleanWatch(await request.json().catch(() => null));
    if (!watch) return json({ error: 'query and sources are required' }, 400);
    if (!await hasPro(new FirestoreRest(firestoreConfig(env), fixedToken(idToken)), uid)) return json({ error: tell().proRequired }, 403);
    const at = Date.now();
    const { found, failed } = await searchPapers(watch, at - 30 * 86_400_000, at);
    const { fresh } = newPapers(found, []);
    return json({ papers: forMessage(fresh), count: fresh.length, failed }, 200);
};
