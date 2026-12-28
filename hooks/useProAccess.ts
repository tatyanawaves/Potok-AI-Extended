import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { isTrialGrant, newTrial } from '../services/proTrial';

export interface ProAccess {
    pro: boolean;
    /** When the free trial ends or ended; null for any other access. */
    trialUntil: number | null;
}

export function useProAccess(uid: string | null): ProAccess {
    const [grant, setGrant] = useState<{ uid: string; expiresAt: number; trial: boolean } | null>(null);
    const expiresAt = grant?.uid === uid ? grant.expiresAt : 0;
    const [, refresh] = useState(0);

    useEffect(() => {
        if (!uid) return;
        const ref = doc(db, 'entitlements', uid);
        let trialRequested = false;
        return onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
            // Only what the server holds counts: not the cache, and not a
            // trial it has yet to accept.
            const confirmed = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
            if (confirmed && !snapshot.exists() && !trialRequested) {
                trialRequested = true;
                // Another tab may have been first; its grant arrives here too.
                setDoc(ref, newTrial(Date.now())).catch(err => console.warn('Pro trial was not started', err));
            }
            const data = snapshot.data();
            const expiry = data?.proUntilMs;
            setGrant(confirmed && data && typeof expiry === 'number'
                ? { uid, expiresAt: expiry, trial: isTrialGrant(data) } : null);
        }, () => setGrant(null));
    }, [uid]);

    useEffect(() => {
        let timer: number | undefined;
        function checkExpiry() {
            const remaining = expiresAt - Date.now();
            if (remaining <= 0) refresh(n => n + 1);
            else timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
        }
        if (expiresAt > Date.now()) checkExpiry();
        return () => window.clearTimeout(timer);
    }, [expiresAt]);

    return {
        pro: Boolean(uid && expiresAt > Date.now()),
        trialUntil: grant?.uid === uid && grant.trial ? expiresAt : null
    };
}
