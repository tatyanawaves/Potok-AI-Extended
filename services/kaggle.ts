import { auth } from './firebase';
import { PIPEDREAM_WORKER_URL } from './pipedream';
import { startOAuthConnection } from './connectors';
import { say, uiLanguage } from './uiMessages';
import type { KaggleRun, KaggleStatus, RunOutput } from './kaggleCore';

/** The page's side of worker/src/kaggle.ts. The Kaggle sign-in itself never comes here. */

/** Kaggle has to be signed in to again before this can work. */
export class SignInAgain extends Error {}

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
    throw data.signIn ? new SignInAgain(text) : new Error(text);
};
const ask = async (action: string, body?: object): Promise<any> => (await call(action, body)).json();

export const signInToKaggle = (): Promise<string> => startOAuthConnection('https://www.kaggle.com/mcp');
export const signOutOfKaggle = (): Promise<void> => ask('disconnect');
export const kaggleStatus = (): Promise<KaggleStatus> => ask('status');

export const listRuns = async (board: string): Promise<KaggleRun[]> => (await ask('runs', { board })).runs;

export type NewRun = Pick<KaggleRun, 'id' | 'title' | 'notebook' | 'machine' | 'internet' | 'datasets' | 'minutes'> & { code: string };
export const startRun = async (board: string, run: NewRun): Promise<KaggleRun> => (await ask('start', { board, run })).run;
export const checkRun = (board: string, id: string): Promise<{ run: KaggleRun, output?: RunOutput }> => ask('check', { board, id });
export const forgetRun = (board: string, id: string): Promise<void> => ask('forget', { board, id });
export const codeOfRun = async (board: string, id: string): Promise<string> => (await ask('code', { board, id })).code;
export const runFile = async (board: string, id: string, name: string): Promise<Blob> => (await call('file', { board, id, name })).blob();
