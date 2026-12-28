/** Taking a drawn picture away as a file. */

export const take = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** What a phone's canvas can hold. */
const MAX_PIXELS = 16_000_000;

/** Three times the size on screen: about 300 dots an inch at a column's width. Less for a very large picture. */
export const pngOf = async (svg: string): Promise<Blob> => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const scale = Math.min(3, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.floor(image.width * scale), height: Math.floor(image.height * scale) });
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('png')), 'image/png'));
    } finally { URL.revokeObjectURL(url); }
};
