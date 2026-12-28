import { describe, expect, it } from 'vitest';
import { isTrialGrant, newTrial } from '../services/proTrial';

describe('Pro trial', () => {
    it('lasts seven days', () => {
        expect(newTrial(1000)).toEqual({ trialStartedAtMs: 1000, proUntilMs: 1000 + 7 * 24 * 3600 * 1000 });
    });

    it('stops being a trial once access is prolonged, and is not a permanent grant', () => {
        const trial = newTrial(1000);
        expect(isTrialGrant(trial)).toBe(true);
        expect(isTrialGrant({ ...trial, proUntilMs: trial.proUntilMs + 1 })).toBe(false);
        expect(isTrialGrant({ proUntilMs: Date.UTC(9999, 11, 31) })).toBe(false);
    });
});
