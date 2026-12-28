// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import Boards from '../components/Boards';
import { sendMessage } from '../services/boards';
import { triggerAgentReplies } from '../services/boardAgent';
import type { AISettings } from '../types';

vi.mock('../services/firebase', () => ({ auth: { currentUser: { uid: 'user' } } }));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: () => () => {} }));
vi.mock('../hooks/useIsWide', () => ({ useIsWide: () => true }));
vi.mock('../services/botLibrary', () => ({ subscribeToBotLibrary: () => () => {} }));
vi.mock('../services/mentionNotifications', () => ({ mentionedPeople: () => [], notifyMentioned: vi.fn() }));
vi.mock('../services/serverReplies', () => ({
    canReplyOnServer: () => false, replyOnServer: vi.fn(), signatureState: async () => undefined,
    subscribeToApprovals: () => () => {}, answerApproval: vi.fn(), subscribeToDrafts: () => () => {}
}));
vi.mock('../services/boards', async () => ({
    ...await import('../services/mentions'), syncBotIds: async () => {}, sendMessage: vi.fn(), subscribeToMessages: () => () => {},
    subscribeToMyBoards: (_uid: string, receive: Function) => {
        receive([{ id: 'board', name: 'Board', memberIds: ['user', 'bot'],
            members: [{ id: 'bot', name: 'Бот', type: 'bot' }] }]);
        return () => {};
    },
    subscribeToChannels: (_id: string, receive: Function) => {
        receive([{ id: 'channel', name: 'general', boardId: 'board' }]);
        return () => {};
    }
}));
vi.mock('../services/boardAgent', () => ({ triggerAgentReplies: vi.fn() }));
vi.mock('../services/serverTasks', () => ({ serverTasksAvailable: () => false }));
vi.mock('../services/orchestrator', () => ({}));
vi.mock('../services/reads', () => ({
    subscribeToReadState: () => () => {}, markRead: vi.fn(async () => {}), EMPTY_READ_STATE: {},
    isBoardUnread: () => false, isChannelUnread: () => false
}));
vi.mock('../services/knowledge', () => ({ subscribeToKnowledge: () => () => {} }));
vi.mock('../services/spend', () => ({ subscribeToSpend: () => () => {} }));
vi.mock('../components/Forward', () => ({ ForwardButton: () => null, ForwardedLabel: () => null }));
vi.mock('../components/MemoryPanel', () => ({ default: () => null }));
vi.mock('../components/ToolAdvisor', () => ({ default: () => null }));

it('one Enter sends one channel message and dispatches one mention under StrictMode', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(createElement(StrictMode, {}, createElement(MemoryRouter, {}, createElement(Boards, {
            pro: true, onProRequired: vi.fn(), settings: { language: 'ru', agentName: 'Tester', userType: 'human' } as AISettings, onViewProfile: vi.fn()
        })))));
        const input = host.querySelector('textarea')!;
        expect(input.placeholder).toContain('#general');
        const content = '@Бот проверь задачу';
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, content);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content, channelId: 'channel' }));
        expect(triggerAgentReplies).toHaveBeenCalledOnce();
        expect(vi.mocked(triggerAgentReplies).mock.calls[0].slice(0, 4)).toEqual([['Бот'], 'user', 'channel', 'board']);
    } finally {
        act(() => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});
