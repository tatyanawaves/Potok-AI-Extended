import { auth } from './firebase';
import { PIPEDREAM_WORKER_URL } from './pipedream';
import { say, uiLanguage } from './uiMessages';
import type { KaggleRun, KaggleStatus, RunOutput } from './kaggleCore';

/** The page's side of worker/src/kaggle.ts. The Kaggle sign-in itself never comes here. */

/** Kaggle has to be signed in to again before this can work. */
export class SignInAgain extends Error {}
/** This sign-in attempt is spent: the next one starts from Kaggle's page. */
export class NewAttempt extends Error {}

const call = async (action: string, body: object = {}): Promise<Response> => {
    const user = auth.currentUser;
    if (!user || !PIPEDREAM_WORKER_URL) throw new Error(say().server.answered(0));
    const response = await fetch(`${PIPEDREAM_WORKER_URL}/kaggle`, {
        method: 'POST',
        headers: { 'Accept-Language': uiLanguage(), Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...body })
    });
    if (response.ok) return response;
    const data = await response.json().catch(() => ({}));
    const text = data.error || say().server.answered(response.status);
    if (data.again) throw new NewAttempt(text);
    throw data.signIn ? new SignInAgain(text) : new Error(text);
};
const ask = async (action: string, body?: object): Promise<any> => (await call(action, body)).json();

/** Kaggle's sign-in page ends with a code; `attempt` says which sign-in the code belongs to. */
export interface SignIn { url: string; attempt: string }
export const signInToKaggle = (): Promise<SignIn> => ask('signin');
export const confirmSignIn = (attempt: string, code: string): Promise<KaggleStatus> => ask('confirm', { attempt, code });
export const signOutOfKaggle = (): Promise<void> => ask('disconnect');
export const kaggleStatus = (): Promise<KaggleStatus> => ask('status');

export const listRuns = async (board: string): Promise<KaggleRun[]> => (await ask('runs', { board })).runs;

export type NewRun = Pick<KaggleRun, 'id' | 'title' | 'notebook' | 'machine' | 'internet' | 'datasets' | 'minutes'> & { code: string };
export const startRun = async (board: string, run: NewRun): Promise<KaggleRun> => (await ask('start', { board, run })).run;
export const checkRun = (board: string, id: string): Promise<{ run: KaggleRun, output?: RunOutput }> => ask('check', { board, id });
export const forgetRun = (board: string, id: string): Promise<void> => ask('forget', { board, id });
export const codeOfRun = async (board: string, id: string): Promise<string> => (await ask('code', { board, id })).code;
export const runFile = async (board: string, id: string, name: string): Promise<Blob> => (await call('file', { board, id, name })).blob();
