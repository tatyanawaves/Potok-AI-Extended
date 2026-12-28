import { describe, expect, it, vi } from 'vitest';
import staging, { isIsolatedReviewStaging, type ReviewStagingEnv } from '../worker/src/reviewStaging';
import { validateReviewStaging, STAGING_REVIEW_WORKER } from '../services/reviewStagingConfig';

const isolated = {
    FIREBASE_PROJECT_ID: 'synthetic-review', REVIEW_STAGING_FIREBASE_PROJECT_ID: 'synthetic-review',
    NEON_REVIEW_DATABASE_URL: 'postgresql://neon_review_login:fixture@ep-soft-thunder-bh2675og.c-10.eu-central-1.aws.neon.tech/neondb',
    ALLOWED_ORIGINS: 'https://review.invalid'
} as ReviewStagingEnv;
const clientEnv = {
    VITE_REVIEW_FIREBASE_PROJECT_ID: 'synthetic-review', VITE_REVIEW_FIREBASE_API_KEY: 'fixture',
    VITE_REVIEW_FIREBASE_APP_ID: 'fixture', VITE_INDEPENDENT_REVIEW: 'true', VITE_REVIEW_WORKER_URL: STAGING_REVIEW_WORKER
};
describe('review staging fail-closed isolation', () => {
    it('rejects live Firebase, missing project, other database host and cloud emulators', () => {
        expect(isIsolatedReviewStaging(isolated)).toBe(true);
        expect(isIsolatedReviewStaging({ ...isolated, FIREBASE_PROJECT_ID: 'neon-extended', REVIEW_STAGING_FIREBASE_PROJECT_ID: 'neon-extended' })).toBe(false);
        expect(isIsolatedReviewStaging({ ...isolated, REVIEW_STAGING_FIREBASE_PROJECT_ID: undefined })).toBe(false);
        expect(isIsolatedReviewStaging({ ...isolated, NEON_REVIEW_DATABASE_URL: 'postgresql://neon_review_login:fixture@other.neon.tech/neondb' })).toBe(false);
        expect(isIsolatedReviewStaging({ ...isolated, AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toBe(false);
    });
    it('never dispatches a feed, task or Pipedream request', async () => {
        const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
        try {
            for (const pathname of ['/feed', '/pd/connect-token', '/tasks', '/oauth/callback', '/files']) {
                expect((await staging.fetch(new Request('https://review.invalid' + pathname, { method: 'POST' }), isolated)).status).toBe(404);
            }
            const request = new Request('https://review.invalid/review', { method: 'POST', headers: { Origin: 'https://wrong.invalid' } });
            expect((await staging.fetch(request, isolated)).status).toBe(403);
            expect((await staging.fetch(request, { ...isolated, FIREBASE_PROJECT_ID: 'neon-extended' })).status).toBe(503);
            expect(upstream).not.toHaveBeenCalled();
        } finally { vi.unstubAllGlobals(); }
    });
    it('requires explicit isolated preview config and forbids external integration endpoints', () => {
        expect(() => validateReviewStaging(clientEnv)).not.toThrow();
        expect(() => validateReviewStaging({})).toThrow();
        expect(() => validateReviewStaging({ ...clientEnv, VITE_REVIEW_FIREBASE_PROJECT_ID: 'neon-extended' })).toThrow();
        expect(() => validateReviewStaging({ ...clientEnv, VITE_TASKS_WORKER_URL: 'https://production.invalid' })).toThrow();
        expect(() => validateReviewStaging({ ...clientEnv, VITE_REVIEW_WORKER_URL: 'https://production.invalid' })).toThrow();
    });
});
