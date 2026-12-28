import { auth } from './firebase';
import { PIPEDREAM_WORKER_URL } from './pipedream';
import { isReadableText, keptText } from './attachmentText';
import { say, uiLanguage } from './uiMessages';

/**
 * Attachments, stored in R2 behind the worker.
 *
 * Firebase Storage would be the obvious home, but it needs the Blaze plan and
 * this project is on Spark. The worker already verifies Firebase ID tokens, so
 * it carries the files too.
 *
 * Downloads go through fetch with an Authorization header rather than a plain
 * URL, so a link cannot leak a private attachment: an <img src> or a shared
 * address carries no credentials and the worker refuses it.
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface Attachment {
    key: string;
    name: string;
    size: number;
    contentType: string;
    text?: string;
}

export const attachmentsAvailable = (): boolean => Boolean(PIPEDREAM_WORKER_URL);

export const isImage = (attachment: Attachment): boolean =>
    attachment.contentType.startsWith('image/');

export const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const authHeader = async (): Promise<string> => {
    const user = auth.currentUser;
    if (!user) throw new Error('Not signed in');
    return `Bearer ${await user.getIdToken()}`;
};

/**
 * Uploads a file for a conversation or a board.
 *
 * The worker decides access differently for each: a conversation id already
 * names its participants, while board membership is checked against Firestore
 * using the caller's own token.
 */
export const uploadAttachment = async (
    target: { conversationId: string } | { boardId: string; channelId: string } | { feed: true },
    file: File
): Promise<Attachment> => {
    if (!PIPEDREAM_WORKER_URL) throw new Error(say().files.noStorage);

    if (file.size > MAX_FILE_BYTES) {
        throw new Error(say().files.tooBig(Math.round(MAX_FILE_BYTES / 1024 / 1024)));
    }

    const url = new URL(`${PIPEDREAM_WORKER_URL}/files/upload`);
    if ('conversationId' in target) {
        url.searchParams.set('conversationId', target.conversationId);
    } else if ('boardId' in target) {
        url.searchParams.set('boardId', target.boardId);
        url.searchParams.set('channelId', target.channelId);
    } else {
        url.searchParams.set('feed', '1');
    }
    url.searchParams.set('name', file.name);

    const response = await fetch(url.toString(), {
        method: 'POST',
        headers: {
            'Accept-Language': uiLanguage(), 'Authorization': await authHeader(),
            'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data as any).error || `Upload failed (${response.status})`);

    const attachment = data as Attachment;
    if ('boardId' in target && isReadableText(file)) {
        const text = await file.text().catch(() => undefined);
        if (text !== undefined) attachment.text = keptText(text);
    }
    return attachment;
};

/** An image attachment as a data: URL, for a model that sees pictures. */
export const fetchAttachmentDataUrl = async (key: string, contentType: string): Promise<string> => {
    if (!PIPEDREAM_WORKER_URL) throw new Error(say().files.noStorage);
    const url = new URL(`${PIPEDREAM_WORKER_URL}/files`);
    url.searchParams.set('key', key);
    const response = await fetch(url.toString(), { headers: { 'Accept-Language': uiLanguage(), 'Authorization': await authHeader() } });
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    const blob = new Blob([await response.arrayBuffer()], { type: contentType });
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
};

/** An attachment's contents as text, with the caller's own access. */
export const fetchAttachmentText = async (key: string): Promise<string> => {
    if (!PIPEDREAM_WORKER_URL) throw new Error(say().files.noStorage);
    const url = new URL(`${PIPEDREAM_WORKER_URL}/files`);
    url.searchParams.set('key', key);
    const response = await fetch(url.toString(), { headers: { 'Accept-Language': uiLanguage(), 'Authorization': await authHeader() } });
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    return response.text();
};

/**
 * Fetches an attachment and hands back an object URL.
 *
 * The caller owns the URL and must revoke it; holding many undisposed blobs
 * keeps their contents in memory for the life of the page.
 */
export const fetchAttachmentUrl = async (attachment: Attachment): Promise<string> => {
    if (!PIPEDREAM_WORKER_URL) throw new Error(say().files.noStorage);

    const url = new URL(`${PIPEDREAM_WORKER_URL}/files`);
    url.searchParams.set('key', attachment.key);

    const response = await fetch(url.toString(), {
        headers: { 'Accept-Language': uiLanguage(), 'Authorization': await authHeader() }
    });

    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error((data as any).error || `Download failed (${response.status})`);
    }

    return URL.createObjectURL(await response.blob());
};

export const removeAttachments = async (attachments: Attachment[]): Promise<void> => {
    if (!attachments.length) return;
    if (!PIPEDREAM_WORKER_URL) throw new Error(say().files.noStorage);
    const authorization = await authHeader();
    for (const { key } of attachments) {
        const response = await fetch(`${PIPEDREAM_WORKER_URL}/files/delete`, {
            method: 'POST',
            headers: { 'Accept-Language': uiLanguage(), Authorization: authorization, 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });
        if (!response.ok) throw new Error(say().files.deleteFailed(response.status));
    }
};

export const purgeStoredFiles = async (boardId: string, channelId?: string) => {
    if (!PIPEDREAM_WORKER_URL) return; // Local, storage-free installations.
    for (;;) {
        const response = await fetch(`${PIPEDREAM_WORKER_URL}/files/purge`, {
            method: 'POST',
            headers: { 'Accept-Language': uiLanguage(), Authorization: await authHeader(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ boardId, channelId })
        });
        if (!response.ok) throw new Error(say().files.purgeFailed(response.status));
        if ((await response.json()).done === true) return;
    }
};

// Individual message deletion has historically tolerated storage outages.
export const deleteAttachments = async (attachments: Attachment[]): Promise<void> => {
    await Promise.all(attachments.map(file => removeAttachments([file]).catch(error =>
        console.error('[Attachments] Could not delete', file.key, error)
    )));
};

/**
 * Copies an attachment into another conversation or board.
 *
 * A key is scoped to the place it was uploaded to, and the worker checks that
 * scope on every download — so a forwarded message cannot simply reuse it:
 * the new readers would be refused. The file is fetched and stored again
 * under the destination instead.
 */
export const copyAttachment = async (
    attachment: Attachment,
    target: { conversationId: string } | { boardId: string; channelId: string }
): Promise<Attachment> => {
    const url = await fetchAttachmentUrl(attachment);

    try {
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], attachment.name, {
            type: attachment.contentType || blob.type || 'application/octet-stream'
        });
        return await uploadAttachment(target, file);
    } finally {
        URL.revokeObjectURL(url);
    }
};

/** Downloads an attachment to disk under its original name. */
export const saveAttachment = async (attachment: Attachment): Promise<void> => {
    const url = await fetchAttachmentUrl(attachment);

    try {
        const link = document.createElement('a');
        link.href = url;
        link.download = attachment.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
    } finally {
        URL.revokeObjectURL(url);
    }
};
