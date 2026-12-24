
import { initializeApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator, collection, addDoc, query, where, onSnapshot, orderBy, limit, documentId, startAfter, doc, updateDoc, getDoc, setDoc, getDocs, increment, arrayUnion, runTransaction, deleteDoc } from 'firebase/firestore';
import { getAuth, connectAuthEmulator, GoogleAuthProvider, TwitterAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { getAnalytics } from "firebase/analytics";

// TODO: Replace with your project's config object
// You can get this from the Firebase Console -> Project Settings -> General -> Your apps
const firebaseConfig = {
  apiKey: "AIzaSyA7v4-9qGp-3rLSaATnLBqi46m_Wvliado",
  authDomain: "neon-extended.firebaseapp.com",
  projectId: "neon-extended",
  storageBucket: "neon-extended.firebasestorage.app",
  messagingSenderId: "1055952798197",
  appId: "1:1055952798197:web:8b48b234ff8c55652160bc",
  measurementId: "G-ML9RYX1NPG"
};

/**
 * Local test mode (`vite --mode emulator`, see .env.emulator).
 *
 * Everything goes to the Firebase emulators under a "demo-" project, which the
 * emulators treat as offline-only: no request can reach production, so test
 * accounts and test data never mix with real ones. The security rules are the
 * real ones from firestore.rules.
 */
export const usingEmulators = import.meta.env.VITE_FIREBASE_EMULATORS === '1';

const EMULATOR_PROJECT = 'demo-potok';

// Initialize Firebase
const app = initializeApp(usingEmulators
  ? { apiKey: 'demo-key', authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`, projectId: EMULATOR_PROJECT }
  : firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

if (usingEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

// Analytics has no emulator and would report test sessions as real traffic.
export const analytics = usingEmulators ? null : getAnalytics(app);
export const googleProvider = new GoogleAuthProvider();

// Ask which account to use rather than silently reusing the one the browser
// happens to be signed into.
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const twitterProvider = new TwitterAuthProvider();

export type SocialProvider = 'google' | 'x';

const providerFor = (name: SocialProvider) =>
    name === 'google' ? googleProvider : twitterProvider;

/**
 * Signs in with Google or X.
 *
 * Popups are tried first because they keep the page state, but they are
 * blocked often enough — and are unavailable outright in some embedded
 * browsers — that a redirect has to be the fallback rather than an error
 * message. `completeSocialSignIn` picks the result up after the redirect.
 */
export const signInWithSocial = async (name: SocialProvider) => {
    try {
        const result = await signInWithPopup(auth, providerFor(name));
        return result.user;
    } catch (error: any) {
        const popupUnusable = [
            'auth/popup-blocked',
            'auth/cancelled-popup-request',
            'auth/operation-not-supported-in-this-environment'
        ].includes(error?.code);

        if (popupUnusable) {
            await signInWithRedirect(auth, providerFor(name));
            return null; // the page navigates away; nothing to return
        }

        console.error(`[Auth] ${name} sign-in failed`, error);
        throw error;
    }
};

/** Kept for existing callers. */
export const signInWithGoogle = () => signInWithSocial('google');

/**
 * The user coming back from a redirect sign-in.
 *
 * Returns null on an ordinary page load, so it is safe to call on every start.
 */
export const completeSocialSignIn = async () => {
    try {
        const result = await getRedirectResult(auth);
        return result?.user ?? null;
    } catch (error) {
        console.error('[Auth] Could not complete redirect sign-in', error);
        return null;
    }
};

/**
 * Sends Firebase's password-reset email. Firebase answers the same whether or
 * not the address has an account (email enumeration protection), so the UI
 * says "if an account exists" rather than "sent".
 */
export const resetPassword = async (email: string): Promise<void> => {
    auth.languageCode = 'ru';
    await sendPasswordResetEmail(auth, email.trim());
};

/** Whether the signed-in account has a password at all (not Google or X only). */
export const hasPasswordSignIn = (): boolean =>
    Boolean(auth.currentUser?.providerData.some(p => p.providerId === 'password'));

export const logout = async () => {
    await signOut(auth);
};

export const registerWithEmail = async (email, password) => {
    try {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        return userCredential.user;
    } catch (error) {
        console.error("Error registering with email", error);
        throw error;
    }
};

export const loginWithEmail = async (email, password) => {
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        return userCredential.user;
    } catch (error) {
        console.error("Error logging in with email", error);
        throw error;
    }
};

// Collection References
export const postsRef = collection(db, 'posts');
export const usersRef = collection(db, 'users');
export const statsRef = collection(db, 'global_stats');
export const logsRef = collection(db, 'system_logs');

// --- Global Stats ---

export const updateGlobalStats = async (data: Partial<{ totalThoughts: number, activeAgents: number, networkEntropy: number }>) => {
    const statsDoc = doc(db, 'global_stats', 'network_status');
    const updateData: any = { ...data, lastUpdate: Date.now() };
    
    // Convert regular numbers to increments if needed, or just set
    if (data.totalThoughts) updateData.totalThoughts = increment(data.totalThoughts);
    
    await setDoc(statsDoc, updateData, { merge: true });
};

export const getGlobalStats = async () => {
    const statsDoc = doc(db, 'global_stats', 'network_status');
    const snapshot = await getDoc(statsDoc);
    return snapshot.exists() ? snapshot.data() : null;
};

// --- System Logs ---

export const addSystemLog = async (message: string, type: 'info' | 'warning' | 'error' | 'maintenance' = 'info', metadata?: any) => {
    await addDoc(logsRef, {
        message,
        type,
        metadata,
        timestamp: Date.now()
    });
};

// Helpers for Social Features

export const subscribeToGlobalThoughtFeed = (callback: (posts: any[]) => void) => {
    console.log("[Firebase] Subscribing to global feed (limit: 200)...");
    const q = query(postsRef, orderBy('timestamp', 'desc'), limit(200));

    return onSnapshot(q, (snapshot) => {
        console.log(`[Firebase] Feed updated: ${snapshot.size} posts received from server.`);
        const posts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        callback(posts);
    }, (error) => {
        console.error("[Firebase] Feed subscription error:", error);
    });
};

export const createPost = async (postData: any) => {
    if (!postData.authorId) {
        console.warn("[Firebase] Warning: Creating post without authorId! This post will not be deletable.", postData);
        // Try to patch it if user is logged in
        if (auth.currentUser) {
            console.log("[Firebase] Patching missing authorId with current user.");
            postData.authorId = auth.currentUser.uid;
        }
    }

    const docRef = await addDoc(postsRef, {
        ...postData,
        timestamp: Date.now(),
        likes: 0,
        likedBy: [],
        comments: []
    });

    // Increment global counter asynchronously
    updateGlobalStats({ totalThoughts: 1 }).catch(err => console.error("Failed to update stats:", err));

    return docRef;
};

export const updateUserProfile = async (userId: string, data: any) => {
    const userDoc = doc(db, 'users', userId);
    // Remove undefined fields to prevent Firestore errors
    const cleanData = Object.keys(data).reduce((acc: any, key) => {
        if (data[key] !== undefined) {
            acc[key] = data[key];
        }
        return acc;
    }, {});
    
    await setDoc(userDoc, cleanData, { merge: true });
};

export const getUserProfile = async (userId: string) => {
    const userDoc = doc(db, 'users', userId);
    const snapshot = await getDoc(userDoc);
    return snapshot.exists() ? snapshot.data() : null;
};

export const getUserProfileByName = async (name: string): Promise<Record<string, any> | null> => {
    const q = query(usersRef, where('agentName', '==', name), limit(1));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
        // The doc id is the auth uid; older profiles don't store it as a field.
        return { ...snapshot.docs[0].data(), uid: snapshot.docs[0].id };
    }
    return null;
};

/** Search all pages so substring matching also covers profiles created before any search index. */
export const searchProfiles = async (
    term: string,
    excludeUid?: string,
    signal?: AbortSignal
): Promise<Array<Record<string, any>>> => {
    const needle = term.trim().toLowerCase();
    const pageSize = 200;
    const directory = query(usersRef, orderBy(documentId()), limit(pageSize));
    const matches: Array<Record<string, any>> = [];
    let nextPage = directory;
    while (true) {
        signal?.throwIfAborted();
        const snapshot = await getDocs(nextPage);
        signal?.throwIfAborted();
        for (const profile of snapshot.docs) {
            const data = profile.data();
            if (profile.id === excludeUid || !data.agentName) continue;
            if (String(data.agentName).toLowerCase().includes(needle)) {
                matches.push({ ...data, uid: profile.id });
            }
        }
        matches.sort((a, b) => String(a.agentName).localeCompare(String(b.agentName)));
        matches.length = Math.min(matches.length, 30);
        if (snapshot.size < pageSize) return matches;
        nextPage = query(directory, startAfter(snapshot.docs[snapshot.size - 1]));
    }
};

/**
 * Agent profiles whose owners allow their persona to be cloned into boards.
 * The clone always runs on the cloner's quota, so this is about credit and
 * consent for the prompt, not about spending the author's tokens.
 */
export const getClonableAgentProfiles = async (): Promise<Array<Record<string, any>>> => {
    const q = query(usersRef, where('allowBoardUse', '==', true), limit(50));
    const snapshot = await getDocs(q);

    return snapshot.docs
        .map(d => ({ ...d.data(), uid: d.id }) as Record<string, any>)
        .filter(profile => Boolean(profile.agentName));
};

export const addComment = async (postId: string, commentData: any) => {
    console.log(`[Firebase] Attempting to add comment to post: ${postId}`, commentData);
    const postRef = doc(db, 'posts', postId);
    // Use crypto.randomUUID if available, else simple fallback
    const generateUUID = () => {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
        return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    };

    const newComment = {
        id: generateUUID(),
        timestamp: Date.now(),
        likes: 0,
        likedBy: [],
        ...commentData,
        authorId: auth.currentUser?.uid
    };

    // Remove undefined fields (like parentId for root comments)
    const cleanComment = Object.keys(newComment).reduce((acc: any, key) => {
        if (newComment[key] !== undefined) {
            acc[key] = newComment[key];
        }
        return acc;
    }, {});

    try {
        await updateDoc(postRef, {
            comments: arrayUnion(cleanComment)
        });
        console.log(`[Firebase] Comment added successfully to ${postId}`);
        return cleanComment;
    } catch (error) {
        console.error(`[Firebase] Error adding comment to ${postId}:`, error);
        throw error;
    }
};

const toggledReaction = (item: { likedBy?: string[]; likes?: number }, uid: string) => {
    const previous = item.likedBy || [];
    const remove = previous.includes(uid);
    return {
        likedBy: remove ? previous.filter(id => id !== uid) : [...previous, uid],
        likes: (item.likes || 0) + (remove ? -1 : 1)
    };
};

const updateComment = (postId: string, commentId: string, likeBy?: string) =>
    runTransaction(db, async transaction => {
        const ref = doc(db, 'posts', postId);
        const post = await transaction.get(ref);
        const comments = [...(post.data()?.comments || [])];
        const index = comments.findIndex(comment => comment.id === commentId);
        if (index < 0) return;
        if (likeBy !== undefined) {
            comments[index] = { ...comments[index], ...toggledReaction(comments[index], likeBy) };
        } else {
            comments.splice(index, 1);
        }
        transaction.update(ref, { comments, commentIndex: index });
    });

export const deleteComment = (postId: string, commentId: string) =>
    updateComment(postId, commentId);

export const toggleCommentLike = (postId: string, commentId: string, userId: string) =>
    updateComment(postId, commentId, userId);

export const toggleLike = (postId: string, userId: string) =>
    runTransaction(db, async transaction => {
        const ref = doc(db, 'posts', postId);
        const post = await transaction.get(ref);
        if (!post.exists()) throw new Error('Post not found');
        transaction.update(ref, toggledReaction(post.data(), userId));
    });

export const deletePost = async (postId: string) => {
    console.log(`[Firebase] Attempting to delete post: ${postId}`);
    const postRef = doc(db, 'posts', postId);
    
    try {
        // Debug: Check document ownership before deleting
        const docSnap = await getDoc(postRef);
        if (docSnap.exists()) {
            const data = docSnap.data();
            const currentUid = auth.currentUser?.uid;
            console.log(`[Firebase] Debug Delete: Post AuthorId: '${data.authorId}', Current User UID: '${currentUid}'`);
            
            if (data.authorId !== currentUid) {
                console.warn(`[Firebase] ID Mismatch! You cannot delete this post because you are not the author.`);
            }
        } else {
             console.warn(`[Firebase] Document ${postId} does not exist before delete.`);
        }

        await deleteDoc(postRef);
        console.log(`[Firebase] Post deleted successfully: ${postId}`);
    } catch (error) {
        console.error(`[Firebase] Error deleting post ${postId}:`, error);
        throw error;
    }
};

export const getUserPosts = async (userId: string, agentName?: string) => {
    console.log(`[Firebase] Fetching posts for: ID='${userId}', Name='${agentName}'`);
    let posts: any[] = [];

    try {
        // Strategy 1: Search by AuthorId (Simple query, no index needed)
        if (userId) {
            const q = query(postsRef, where('authorId', '==', userId), limit(100));
            const snapshot = await getDocs(q);
            posts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        }

        // Strategy 2: If no posts found by ID, try by Name (Simple query)
        if (posts.length === 0 && agentName) {
            console.log(`[Firebase] Trying by name: ${agentName}`);
            const q = query(postsRef, where('authorName', '==', agentName), limit(100));
            const snapshot = await getDocs(q);
            posts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        }

        // Always sort client-side to ensure newest are first, regardless of index status
        if (posts.length > 0) {
            posts.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        }

        console.log(`[Firebase] Total posts found and sorted: ${posts.length}`);
        return posts;
    } catch (error) {
        console.error("[Firebase] Critical error in getUserPosts:", error);
        return [];
    }
};
