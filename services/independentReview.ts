import { auth } from './firebase';
import type { ReviewCard, ReviewConfig, ReviewListItem, ReviewOperation, ReviewSnapshot } from '../types';

const endpoint: string = (import.meta.env.VITE_REVIEW_WORKER_URL ||
    import.meta.env.VITE_TASKS_WORKER_URL || import.meta.env.VITE_PIPEDREAM_WORKER_URL || '').replace(/\/$/, '');
export const reviewUiEnabled = import.meta.env.VITE_INDEPENDENT_REVIEW === 'true' && Boolean(endpoint);

export async function reviewRequest<T>(
    op: ReviewOperation, id?: string, payload?: object, key?: string, signal?: AbortSignal
): Promise<T> {
    const user = auth.currentUser;
    if (!reviewUiEnabled || !user) throw new Error('unavailable');
    const token = await user.getIdToken();
    const response = await fetch(endpoint + '/review', {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ op, id, payload, key })
    });
    const body = await response.json().catch(() => ({}));
    // Do not let a response from a previous account enter the new session.
    if (auth.currentUser?.uid !== user.uid) throw new Error('access_denied');
    if (!response.ok) throw new Error(body.error || 'unavailable');
    return body.data as T;
}

export const reviewConfig = (signal: AbortSignal) => reviewRequest<ReviewConfig>('config', undefined, undefined, undefined, signal);
export const listReviews = (signal?: AbortSignal) => reviewRequest<ReviewListItem[]>('list', undefined, undefined, undefined, signal);
export const getReview = (id: string, signal?: AbortSignal) => reviewRequest<ReviewCard>('get', id, undefined, undefined, signal);

export const initialSnapshot = (text = '', timestamp?: number, kind: ReviewSnapshot['kind'] = 'excerpt'): ReviewSnapshot => ({
    text, version: new Date(timestamp && Number.isFinite(timestamp) && Math.abs(timestamp) <= 8.64e15 ?
        timestamp : Date.now()).toISOString(),
    kind, instruction: '', sources: '', categories: []
});
