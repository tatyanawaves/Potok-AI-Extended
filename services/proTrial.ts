/** The free Neon Pro trial of a new account. firestore.rules checks the same length. */
export const PRO_TRIAL_DAYS = 7;
const PRO_TRIAL_MS = PRO_TRIAL_DAYS * 86_400_000;

export interface ProGrant {
    proUntilMs?: unknown;
    trialStartedAtMs?: unknown;
}

export const newTrial = (now: number) => ({ proUntilMs: now + PRO_TRIAL_MS, trialStartedAtMs: now });

/** False once a payment or a grant has moved the end beyond the trial itself. */
export const isTrialGrant = (grant: ProGrant): boolean =>
    typeof grant.trialStartedAtMs === 'number' && typeof grant.proUntilMs === 'number'
    && grant.proUntilMs <= grant.trialStartedAtMs + PRO_TRIAL_MS;
