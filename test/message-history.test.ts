// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useMessageHistory } from '../hooks/useMessageHistory';
import type { HistoryListener } from '../services/messageHistory';

it('anchors a visible row on prepend and append, and ignores an old chat after switching', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    let receive!: HistoryListener<string>;
    const subscribe = (next: HistoryListener<string>) => { receive = next; return () => {}; };
    let state!: ReturnType<typeof useMessageHistory<string>>;
    function Chat({ listen }: { listen: typeof subscribe }) {
        state = useMessageHistory(listen);
        return createElement('div', state.scrollProps, state.rows.map(id =>
            createElement('div', { key: id, 'data-message': true }, id)));
    }
    try {
        act(() => root.render(createElement(Chat, { listen: subscribe })));
        let finish!: () => void;
        const page = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
        act(() => receive(['a', 'b', 'c'], page));
        const el: HTMLDivElement = state.scrollProps.ref.current!;
        Object.defineProperties(el, { clientHeight: { value: 45 }, scrollHeight: { value: 300 } });
        const a = el.firstElementChild as HTMLElement;
        vi.spyOn(a, 'getBoundingClientRect').mockImplementation(() => {
            const top = Array.from(el.children).indexOf(a) * 100 - el.scrollTop;
            return { top, bottom: top + 100 } as DOMRect;
        });
        // Lay out the remaining rows below the viewport in jsdom.
        for (const row of Array.from(el.children).slice(1))
            vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ bottom: 200 } as DOMRect);
        el.scrollTop = 20;
        act(() => state.scrollProps.onScroll());
        act(() => state.scrollProps.onScroll());
        expect(page).toHaveBeenCalledTimes(1);
        act(() => receive(['a', 'b', 'c', 'd'], page));
        expect(el.scrollTop).toBe(20);
        act(() => receive(['old', 'a', 'b', 'c', 'd']));
        expect(el.scrollTop).toBe(120);
        act(() => state.follow());
        expect(el.scrollTop).toBe(300);
        const late = receive;
        act(() => root.render(createElement(Chat, { listen: next => subscribe(next) })));
        await act(async () => { receive(['new chat']); finish(); late(['wrong chat']); });
        expect(state.rows).toEqual(['new chat']);
        expect(state.status).toBe('done');
    } finally { act(() => root.unmount()); vi.unstubAllGlobals(); }
});
