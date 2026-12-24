import { describe, it, expect, vi } from 'vitest';
import worker, { type Env } from '../worker/src/index';
import { createMockUserToken } from '@firebase/util';
import { mayAccessConversation, conversationOfKey, keyFor, boardKeyFor, boardOfKey } from '../worker/src/files';

const A = 'QWnFDPg4ElP0deecnCfJot2ttyf1';
const B = '8g3YsNP5ogZveUzOLShpHyBnW1y2';
const conversation = `dm_${[A, B].sort().join('_')}`;

describe('mayAccessConversation', () => {
    it('admits both participants', () => {
        expect(mayAccessConversation(conversation, A)).toBe(true);
        expect(mayAccessConversation(conversation, B)).toBe(true);
    });

    it('refuses anyone else', () => {
        // The whole access check rests on this: a signed-in stranger holding a
        // valid token must not be able to read someone else's attachment.
        expect(mayAccessConversation(conversation, 'uid-stranger')).toBe(false);
    });

    it('refuses an id that is not a conversation', () => {
        expect(mayAccessConversation('boards/abc', A)).toBe(false);
        expect(mayAccessConversation('', A)).toBe(false);
    });
});

describe('conversationOfKey', () => {
    it('reads the conversation out of a key', () => {
        expect(conversationOfKey(`dm/${conversation}/abc-photo.png`)).toBe(conversation);
    });

    it('rejects a key outside the dm namespace', () => {
        // Without this a crafted key could point anywhere in the bucket.
        expect(conversationOfKey('other/thing/file.png')).toBeNull();
        expect(conversationOfKey('file.png')).toBeNull();
    });
});

describe('keyFor', () => {
    it('places the file under its conversation', () => {
        expect(keyFor(conversation, 'photo.png')).toMatch(
            new RegExp(`^dm/${conversation}/[0-9a-f-]{36}-photo\\.png$`)
        );
    });

    it('strips path separators out of the name', () => {
        // A name like "../../secret" must not be able to climb the key space.
        const key = keyFor(conversation, '../../escape.txt');
        expect(conversationOfKey(key)).toBe(conversation);
        expect(key).not.toContain('..');
    });

    it('keeps non-Latin names readable', () => {
        expect(keyFor(conversation, 'договор.pdf')).toContain('договор.pdf');
    });

    it('falls back to a placeholder when nothing usable is left', () => {
        expect(keyFor(conversation, '///')).toMatch(/-file$/);
    });
});

describe('board keys', () => {
    const board = '3UYvjxvoL0Hy4O5StEhb';

    it('places a board file under its board', () => {
        expect(boardKeyFor(board, 'схема.png')).toMatch(
            new RegExp(`^board/${board}/[0-9a-f-]{36}-схема\.png$`)
        );
    });

    it('reads the board out of a key', () => {
        expect(boardOfKey(`board/${board}/abc-схема.png`)).toBe(board);
    });

    it('does not mistake a conversation key for a board one, or the reverse', () => {
        // The two namespaces are checked by different rules — a key answering
        // to both would let a DM participant reach board files.
        const dmKey = keyFor(`dm_${A}_${B}`, 'x.png');
        expect(boardOfKey(dmKey)).toBeNull();
        expect(conversationOfKey(boardKeyFor(board, 'x.png'))).toBeNull();
    });

    it('rejects a key outside both namespaces', () => {
        expect(boardOfKey('secrets/x.png')).toBeNull();
        expect(conversationOfKey('secrets/x.png')).toBeNull();
    });
});

describe('scoped R2 cleanup', () => {
    it('purges only the locked channel as its owner, including unlinked uploads', async () => {
        const keys = new Set(['board/demo/channels/a/file', 'board/demo/channels/ab/file', 'board/demo/legacy']);
        const bucket = {
            list: async ({ prefix }: { prefix: string }) => ({
                objects: [...keys].filter(key => key.startsWith(prefix)).map(key => ({ key }))
            }),
            delete: async (page: string[]) => page.forEach(key => keys.delete(key))
        };
        const env = {
            ALLOWED_ORIGINS: '', AUTH_EMULATOR_HOST: 'localhost', FIREBASE_PROJECT_ID: 'demo-potok', FILES: bucket
        } as unknown as Env;
        let locked = false;
        vi.stubGlobal('fetch', async (url: string) => Response.json({
            fields: url.endsWith('/boards/demo') ? { ownerId: { stringValue: 'owner' } }
                : { deleting: { booleanValue: locked } },
            name: url
        }));
        const purge = (uid: string) => worker.fetch(new Request('http://localhost/files/purge', {
            method: 'POST',
            headers: { Authorization: `Bearer ${createMockUserToken({ sub: uid }, 'demo-potok')}` },
            body: JSON.stringify({ boardId: 'demo', channelId: 'a' })
        }), env);
        try {
            expect((await purge('owner')).status).toBe(403);
            locked = true;
            expect((await purge('member')).status).toBe(403);
            expect(await (await purge('owner')).json()).toEqual({ done: false });
            expect(await (await purge('owner')).json()).toEqual({ done: true });
            expect([...keys]).toEqual(['board/demo/channels/ab/file', 'board/demo/legacy']);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
