import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../services/firebase';

export function useProAccess(uid: string | null) {
    const [grant, setGrant] = useState<{ uid: string; expiresAt: number } | null>(null);
    const expiresAt = grant?.uid === uid ? grant.expiresAt : 0;
    const [, refresh] = useState(0);

    useEffect(() => {
        if (!uid) return;
        return onSnapshot(doc(db, 'entitlements', uid), { includeMetadataChanges: true }, snapshot => {
            const expiry = snapshot.data()?.proUntilMs;
            setGrant(!snapshot.metadata.fromCache && typeof expiry === 'number'
                ? { uid, expiresAt: expiry } : null);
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

    return Boolean(uid && expiresAt > Date.now());
}
