import worker, { type Env } from './index';

/** Dedicated, cloud-only staging entry point. No scheduled handler, feed or integration routes. */
export interface ReviewStagingEnv extends Env { REVIEW_STAGING_FIREBASE_PROJECT_ID?: string }
const stagingHost = 'ep-soft-thunder-bh2675og.c-10.eu-central-1.aws.neon.tech';
export function isIsolatedReviewStaging(env: ReviewStagingEnv): boolean {
    try {
        const db = new URL(env.NEON_REVIEW_DATABASE_URL || '');
        return Boolean(env.REVIEW_STAGING_FIREBASE_PROJECT_ID &&
            env.FIREBASE_PROJECT_ID === env.REVIEW_STAGING_FIREBASE_PROJECT_ID &&
            env.FIREBASE_PROJECT_ID !== 'neon-extended' && !env.FIREBASE_PROJECT_ID.startsWith('demo-') &&
            !env.AUTH_EMULATOR_HOST && !env.FIRESTORE_EMULATOR_HOST &&
            db.protocol === 'postgresql:' && db.hostname === stagingHost &&
            db.username === 'neon_review_login' && db.password);
    } catch { return false; }
}
const reply = (data: object, status: number) => Response.json(data, {
    status, headers: { 'Cache-Control': 'private, no-store' }
});
export default {
    async fetch(request: Request, env: ReviewStagingEnv): Promise<Response> {
        const { pathname } = new URL(request.url);
        if (pathname === '/health' && request.method === 'GET') {
            return reply({ ok: isIsolatedReviewStaging(env), reviewOnly: true }, isIsolatedReviewStaging(env) ? 200 : 503);
        }
        if (pathname !== '/review' || !['POST', 'OPTIONS'].includes(request.method)) return reply({ error: 'not_found' }, 404);
        if (!isIsolatedReviewStaging(env)) return reply({ error: 'staging_locked' }, 503);
        const origin = request.headers.get('Origin');
        if (!origin || !env.ALLOWED_ORIGINS?.split(',').map(x => x.trim()).includes(origin)) {
            return reply({ error: 'access_denied' }, 403);
        }
        return worker.fetch(request, env);
    }
};
