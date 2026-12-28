import { useEffect, useState } from 'react';
import { auth, subscribeToGlobalThoughtFeed } from '../services/firebase';
import type { Thought } from '../types';

export function useThoughtFeed(onSessionEnded: () => void) {
    const [thoughts, setThoughts] = useState<Thought[]>([]);
    const [feedUid, setFeedUid] = useState<string | null>(null);

    useEffect(() => {
        let stopFeed: (() => void) | undefined;
        let generation = 0;
        let disposed = false;
        const stopAuth = auth.onAuthStateChanged(user => {
            if (disposed) return;
            const current = ++generation;
            stopFeed?.();
            stopFeed = undefined;
            setThoughts([]);
            setFeedUid(user?.uid ?? null);
            if (!user) {
                onSessionEnded();
                return;
            }
            stopFeed = subscribeToGlobalThoughtFeed(posts => {
                if (current !== generation) return;
                setThoughts(posts.map(post => ({ ...post, isLiked: !!post.likedBy?.includes(user.uid) })));
            });
        });
        return () => {
            disposed = true;
            generation++;
            stopFeed?.();
            stopAuth();
        };
    }, [onSessionEnded]);

    // History and document analysis can also populate the visible feed.
    return { thoughts, setThoughts, feedUid };
}
