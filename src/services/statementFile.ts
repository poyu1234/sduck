import type { StatementImage, StatementSource } from './ai';

// Statement files are read by the gateway on this machine (server/fileText.ts);
// pictures have no text to read and go to the model as they are, made smaller.

export const STATEMENT_FILES = '.csv,.txt,.tsv,.xls,.xlsx,.pdf';
export const STATEMENT_IMAGES = 'image/*';
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_SIDE = 2200;

export class StatementFileError extends Error {
    /** The file opens with a (different) password */
    readonly needsPassword: boolean;
    constructor(message: string, needsPassword = false) { super(message); this.needsPassword = needsPassword; }
}

async function shrink(file: File): Promise<StatementImage> {
    const bitmap = await createImageBitmap(file).catch(() => { throw new StatementFileError('這張圖片打不開，請改存成 JPG 或 PNG'); });
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return { mimeType: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.88).split(',')[1] };
}

export async function readStatementFile(file: File, password = ''): Promise<StatementSource> {
    if (file.size > MAX_BYTES) throw new StatementFileError('檔案超過 20 MB，請分成幾份');
    if (file.type.startsWith('image/')) return { image: await shrink(file) };
    const response = await fetch('/api/files/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', ...(password ? { 'X-File-Password': encodeURIComponent(password) } : {}) },
        body: file,
    });
    const body = await response.json().catch(() => null) as { text?: string; error?: string; code?: string } | null;
    if (!response.ok || typeof body?.text !== 'string') {
        throw new StatementFileError(body?.error ?? '讀取檔案失敗', body?.code === 'password' || body?.code === 'wrong_password');
    }
    return { text: body.text.trim() };
}
