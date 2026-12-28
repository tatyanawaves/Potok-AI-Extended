import type { MessageAttachment } from '../types';

/**
 * How long a board keeps its messages, when its owner has set a term. Pure.
 *
 * Off unless `retention` is on the board. The server (worker/src/retention)
 * then erases, once a week, what the owner could erase by hand in ./boardData.
 */

export const DAY = 86_400_000;
export const RETENTION_DAYS = [30, 90, 180, 365, 1095] as const;
export type RetentionDays = typeof RETENTION_DAYS[number];
/** Before the first erasure, to take an archive or change one's mind; and between two. */
export const RETENTION_PAUSE = 7 * DAY;

export interface Retention {
    days: RetentionDays;
    /** The next erasure; moved on by the server when one is complete. */
    nextAt: number;
}

/** Anything not exactly understood means: erase nothing. */
export const cleanRetention = (value: any): Retention | null =>
    RETENTION_DAYS.includes(value?.days) && Number.isFinite(value.nextAt) && value.nextAt > 0
        ? { days: value.days, nextAt: value.nextAt } : null;

/** The server has not managed it, as a rule because the owner's sign-in has ended. */
export const isStuck = (retention: Retention, now: number): boolean => now - retention.nextAt > 2 * DAY;

export const TASK_OVER = ['done', 'stopped', 'failed'];

/** A message's own files. References in a message cannot authorize cleanup in another board or DM. */
export const filesOf = (message: { attachments?: MessageAttachment[] }, boardId: string, channelId: string): MessageAttachment[] => {
    const prefix = `board/${boardId}/`;
    return (message.attachments || []).filter(({ key }) => key.startsWith(prefix) && (
        !key.slice(prefix.length).includes('/') || key.startsWith(`${prefix}channels/${channelId}/`)
    ));
};
