import { secureStorage } from './encryption';

export function readMcpTokens(uid: string): Record<string, string> {
    const raw = secureStorage.getItem(`mcpTokens:${uid}`);
    if (!raw) return {};
    try {
        const values = JSON.parse(raw);
        return Object.fromEntries(Object.entries(values).filter((pair): pair is [string, string] =>
            typeof pair[1] === 'string'));
    } catch {
        return {};
    }
}

export function saveMcpTokens(uid: string, tokens: Record<string, string>) {
    const key = `mcpTokens:${uid}`;
    if (Object.keys(tokens).length) secureStorage.setItem(key, JSON.stringify(tokens));
    else secureStorage.removeItem(key);
}
