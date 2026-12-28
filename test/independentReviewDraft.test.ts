// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewInboxButton, ReviewProvider } from '../components/IndependentReview';
import * as reviews from '../services/independentReview';

const session = vi.hoisted(() => ({ auth: { currentUser: { uid: 'a' } }, change: (_: unknown) => {} }));
vi.mock('../services/firebase', () => ({ auth: session.auth }));
vi.mock('firebase/auth', () => ({
    onAuthStateChanged: (_: unknown, listener: (user: unknown) => void) => { session.change = listener; return () => {}; }
}));
vi.mock('../services/independentReview', () => ({
    reviewUiEnabled: true, reviewConfig: vi.fn(), listReviews: vi.fn(), getReview: vi.fn(), reviewRequest: vi.fn(),
    initialSnapshot: () => ({ text: '', version: '', kind: 'excerpt', instruction: '', sources: '', categories: [] })
}));

const card = {
    id: 'r1', role: 'A', organizer: 'o', createdAt: '2026-12-28', archivedAt: null, revealedAt: null, members: [],
    snapshot: { text: 'x', version: 'v1', kind: 'excerpt', instruction: 'i', sources: 's', categories: ['c'] },
    draft: null as unknown, ownSubmission: null as unknown
};
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const click = (text: string) => act(async () => {
    [...host.querySelectorAll('button')].find(b => b.textContent!.includes(text))!.click();
});
const answer = () => host.querySelectorAll<HTMLInputElement>('section input')[0];
const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(answer(), value);
    answer().dispatchEvent(new Event('input', { bubbles: true }));
});
const setHidden = (hidden: boolean) => act(async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
});
const openCard = async () => { await click('Independent'); await click('Reviewer A'); };

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    session.auth.currentUser = { uid: 'a' };
    vi.mocked(reviews.reviewConfig).mockResolvedValue({ available: true, createEnabled: false });
    vi.mocked(reviews.listReviews).mockResolvedValue([{
        id: 'r1', role: 'A', accepted_at: 'x', created_at: '2026-12-28', archived_at: null, revealed_at: null
    }]);
    vi.mocked(reviews.getReview).mockImplementation(async () => ({ ...card }) as never);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => root.render(createElement(ReviewProvider,
        { language: 'en', contacts: [], children: createElement(ReviewInboxButton) })));
    await openCard();
});
afterEach(async () => {
    await setHidden(false);
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
});

it('clears the card while the tab is hidden and gives unsaved text back', async () => {
    await type('unsaved answer');
    await setHidden(true);
    expect(host.querySelectorAll('section input')).toHaveLength(0);
    await setHidden(false);
    expect(answer().value).toBe('unsaved answer');
});

it('keeps unsaved text when the window is closed and opened again', async () => {
    await type('unsaved answer');
    await click('×');
    await openCard();
    expect(answer().value).toBe('unsaved answer');
});

it('drops unsaved text once the account changes', async () => {
    await type('unsaved answer');
    session.auth.currentUser = { uid: 'b' };
    await act(async () => session.change({ uid: 'b' }));
    await openCard();
    expect(answer().value).toBe('');
});
