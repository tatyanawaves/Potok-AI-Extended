import { useLayoutEffect, useRef, useState } from 'react';
import type { HistoryListener, OlderPage } from '../services/messageHistory';

export function useMessageHistory<T>(subscribe: (next: HistoryListener<T>, fail: () => void) => () => void) {
    const [rows, setRows] = useState<T[]>([]);
    const [status, setStatus] = useState<'done' | 'ready' | 'busy' | 'error'>('done');
    const [attempt, setAttempt] = useState(0);
    const older = useRef<OlderPage>();
    const terminal = useRef(false);
    const generation = useRef(0);
    const busy = useRef(false);
    const pinned = useRef(true);
    const anchor = useRef<{ node: HTMLElement; top: number } | null>(null);
    const container = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        setRows([]);
        setStatus('done');
        terminal.current = false;
        pinned.current = true;
        anchor.current = null;
        older.current = undefined;
        busy.current = false;
        const version = ++generation.current;
        const stop = subscribe((messages, more) => {
            if (version !== generation.current) return;
            older.current = more;
            setRows(messages);
            if (!busy.current) setStatus(more ? 'ready' : 'done');
        }, () => {
            if (version !== generation.current) return;
            terminal.current = true;
            older.current = undefined;
            setStatus('error');
        });
        return () => { generation.current++; stop(); };
    }, [subscribe, attempt]);

    async function load() {
        if (busy.current) return;
        if (!older.current) {
            if (status === 'error') setAttempt(n => n + 1);
            return;
        }
        const version = generation.current;
        busy.current = true;
        setStatus('busy');
        try {
            await older.current();
            if (generation.current === version && !terminal.current) setStatus(older.current ? 'ready' : 'done');
        } catch {
            if (generation.current === version) setStatus('error');
        } finally {
            if (generation.current === version) busy.current = false;
        }
    }

    function onScroll() {
        const el = container.current;
        if (!el) return;
        pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
        const top = el.getBoundingClientRect().top;
        const elements = el.querySelectorAll('[data-message]') as NodeListOf<HTMLElement>;
        let low = 0, high = elements.length;
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (elements[middle].getBoundingClientRect().bottom > top) high = middle;
            else low = middle + 1;
        }
        const node = elements[low];
        anchor.current = node ? { node, top: node.getBoundingClientRect().top - top } : null;
        if (!pinned.current && el.scrollTop < 48 && status === 'ready') void load();
    }
    function restore() {
        const el = container.current;
        if (!el) return;
        if (pinned.current) el.scrollTop = el.scrollHeight;
        else if (anchor.current && el.contains(anchor.current.node)) {
            el.scrollTop += anchor.current.node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.current.top;
        }
    }
    /** After sending: go to the end and stay there, even when older messages were being read. */
    function follow() {
        pinned.current = true;
        restore();
    }
    useLayoutEffect(restore, [rows, status]);
    return { rows, status, load, follow, scrollProps: { ref: container, onScroll, onLoadCapture: restore } };
}
