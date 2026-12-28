/** A cloud review preview must never silently use the live Firebase project or other Worker routes. */
export const STAGING_REVIEW_WORKER = 'https://potok-neon-staging.potok.workers.dev';
export function validateReviewStaging(env: Record<string, string | undefined>): void {
    const project = env.VITE_REVIEW_FIREBASE_PROJECT_ID;
    if (!project || !/^[a-z][a-z0-9-]{4,29}$/.test(project) || project === 'neon-extended' || project.startsWith('demo-') ||
        !env.VITE_REVIEW_FIREBASE_API_KEY || !env.VITE_REVIEW_FIREBASE_APP_ID ||
        env.VITE_FIREBASE_EMULATORS === '1' || env.VITE_INDEPENDENT_REVIEW !== 'true' ||
        env.VITE_REVIEW_WORKER_URL?.replace(/\/$/, '') !== STAGING_REVIEW_WORKER ||
        env.VITE_NEON_FEED === 'true' || env.VITE_TASKS_WORKER_URL || env.VITE_PIPEDREAM_WORKER_URL ||
        env.VITE_OPENROUTER_API_KEY || env.VITE_GROQ_API_KEY || env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY) {
        throw new Error('Review staging locked: isolated Firebase, explicit review Worker and no external integrations required.');
    }
}
