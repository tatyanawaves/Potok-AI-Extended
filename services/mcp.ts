/**
 * Minimal MCP (Model Context Protocol) client over Streamable HTTP.
 *
 * Hand-rolled rather than using @modelcontextprotocol/sdk: this runs in the
 * browser with no backend, so it has to degrade gracefully when a server does
 * not expose Mcp-Session-Id to script (a CORS response header has to be listed
 * in Access-Control-Expose-Headers to be readable, and most servers don't).
 * The official transport treats a missing session id as a hard error.
 *
 * Only servers that send permissive CORS headers can be reached at all. Known
 * to work at the time of writing: mcp.deepwiki.com, api.githubcopilot.com/mcp,
 * mcp.linear.app. Zapier and Composio do not allow browser origins and need a
 * server-side proxy.
 */

import { say, uiLanguage } from './uiMessages';

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'potok', version: '1.0.0' };

export interface McpTool {
    name: string;
    description?: string;
    inputSchema: Record<string, any>;
    /** Hints a server may give about a tool; see isDestructiveTool. */
    annotations?: { readOnlyHint?: boolean, destructiveHint?: boolean, title?: string };
}

export interface McpConnection {
    url: string;
    sessionId: string | null;
    tools: McpTool[];
}

interface JsonRpcResponse {
    jsonrpc: '2.0';
    id?: number | string;
    result?: any;
    error?: { code: number; message: string; data?: any };
}

let nextId = 1;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
const networkFetch: FetchLike = (url, init) => fetch(url, init);

export function sameHttpOrigin(url: string, workerUrl: string): boolean {
    try {
        const target = new URL(url);
        return (target.protocol === 'https:' || target.protocol === 'http:') &&
            target.origin === new URL(workerUrl).origin;
    } catch {
        return false;
    }
}

/**
 * Pulls the first JSON-RPC response out of an SSE body.
 *
 * Exported for tests: servers differ in how much framing they send around the
 * payload, and getting this wrong fails silently as "empty response".
 */
export const parseSseFrames = (text: string): JsonRpcResponse | null => {
    for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;

        try {
            const payload = JSON.parse(line.slice(5).trim());
            if (payload && (payload.result !== undefined || payload.error !== undefined)) {
                return payload as JsonRpcResponse;
            }
        } catch {
            // Keep-alive comments and partial frames are expected here.
        }
    }

    return null;
};

/**
 * Streamable HTTP allows a JSON body or an SSE stream for the same request.
 * Reads whichever came back and returns the first JSON-RPC response in it.
 */
const readResponse = async (response: Response): Promise<JsonRpcResponse | null> => {
    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('text/event-stream')) {
        return parseSseFrames(await response.text());
    }

    if (!contentType.includes('application/json')) return null;
    return response.json();
};

const rpc = async (
    url: string,
    method: string,
    params: Record<string, any> | undefined,
    sessionId: string | null,
    token: string | undefined,
    mcpFetch: FetchLike = networkFetch,
    isNotification = false
): Promise<any> => {
    const headers: Record<string, string> = {
        // Never refused by CORS; our own server answers in this language.
        'Accept-Language': uiLanguage(),
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'MCP-Protocol-Version': PROTOCOL_VERSION
    };

    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const body: Record<string, any> = { jsonrpc: '2.0', method };
    if (params) body.params = params;
    if (!isNotification) body.id = nextId++;

    let response: Response;
    try {
        response = await mcpFetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    } catch (error) {
        // A CORS rejection surfaces here as an opaque TypeError.
        throw new Error(
            say().mcp.unreachable(error instanceof Error ? error.message : String(error))
        );
    }

    if (!response.ok) {
        throw new Error(`MCP ${method}: HTTP ${response.status} ${await response.text().catch(() => '')}`.trim());
    }

    if (isNotification) return null;

    const payload = await readResponse(response);
    if (!payload) throw new Error(`MCP ${method}: ${say().mcp.emptyAnswer}`);
    if (payload.error) throw new Error(`MCP ${method}: ${payload.error.message}`);

    return payload.result;
};

/** Handshakes with the server and lists what it can do. */
export const connect = async (url: string, token?: string, mcpFetch: FetchLike = networkFetch): Promise<McpConnection> => {
    const headers: Record<string, string> = {
        // Never refused by CORS; our own server answers in this language.
        'Accept-Language': uiLanguage(),
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'MCP-Protocol-Version': PROTOCOL_VERSION
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const initBody = {
        jsonrpc: '2.0',
        id: nextId++,
        method: 'initialize',
        params: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: CLIENT_INFO
        }
    };

    let response: Response;
    try {
        response = await mcpFetch(url, { method: 'POST', headers, body: JSON.stringify(initBody) });
    } catch (error) {
        throw new Error(
            say().mcp.unreachable(error instanceof Error ? error.message : String(error))
        );
    }

    if (!response.ok) {
        throw new Error(`MCP initialize: HTTP ${response.status}`);
    }

    const init = await readResponse(response);
    if (!init || init.error) {
        throw new Error(`MCP initialize: ${init?.error?.message || say().mcp.emptyAnswer}`);
    }

    // Readable only when the server lists it in Access-Control-Expose-Headers;
    // servers that keep it hidden are generally stateless and work without it.
    const sessionId = response.headers.get('mcp-session-id');

    await rpc(url, 'notifications/initialized', undefined, sessionId, token, mcpFetch, true)
        .catch(() => { /* Optional for stateless servers. */ });

    const listed = await rpc(url, 'tools/list', {}, sessionId, token, mcpFetch);

    return {
        url,
        sessionId,
        tools: (listed?.tools || []) as McpTool[]
    };
};

/** Runs one tool and flattens the result into text for the model. */
export const callTool = async (
    connection: McpConnection,
    name: string,
    args: Record<string, any>,
    token?: string,
    mcpFetch: FetchLike = networkFetch
): Promise<string> => {
    const result = await rpc(
        connection.url,
        'tools/call',
        { name, arguments: args },
        connection.sessionId,
        token, mcpFetch
    );

    if (result?.isError) {
        const detail = (result.content || [])
            .map((part: any) => part?.text || '')
            .join('\n')
            .trim();
        throw new Error(detail || say().mcp.toolFailed);
    }

    const text = (result?.content || [])
        .map((part: any) => {
            if (part?.type === 'text') return part.text;
            if (part?.type === 'resource') return part.resource?.text || '';
            return '';
        })
        .filter(Boolean)
        .join('\n')
        .trim();

    return text || JSON.stringify(result?.structuredContent ?? result ?? {});
};

/** Converts MCP tool definitions into the OpenAI `tools` parameter shape. */
export const toOpenAITools = (tools: McpTool[]) =>
    tools.map(tool => ({
        type: 'function' as const,
        function: {
            name: tool.name,
            description: tool.description || '',
            parameters: tool.inputSchema || { type: 'object', properties: {} }
        }
    }));

/** One instance per browser run or server task. Concurrent turns share its handshake. */
export class McpClient {
    private readonly sessions = new Map<string, Promise<McpConnection>>();

    constructor(
        private readonly tokenFor: (url: string) => Promise<string | undefined>,
        private readonly transport: FetchLike = networkFetch
    ) {}

    connect(url: string, refresh = false): Promise<McpConnection> {
        const cached = this.sessions.get(url);
        if (cached && !refresh) return cached;
        const pending = this.tokenFor(url).then(token => connect(url, token, this.transport));
        this.sessions.set(url, pending);
        pending.catch(() => {
            if (this.sessions.get(url) === pending) this.sessions.delete(url);
        });
        return pending;
    }

    async call(connection: McpConnection, name: string, args: Record<string, unknown>): Promise<string> {
        return callTool(connection, name, args, await this.tokenFor(connection.url), this.transport);
    }
}
