// ------------------------------------------------------------
// Statement files → text, on this machine (nothing is uploaded anywhere).
//
// Every format comes out the same way: one line per row, cells separated by
// tabs, empty cells kept — in a bank statement the column is what tells a
// withdrawal from a deposit.
//   .csv / .txt        UTF-8, UTF-16 or Big5
//   .xls that is HTML  what many Taiwanese brokers and banks export
//   .xlsx              read directly (zip + XML)
//   .pdf               text layer through pdf.js, passwords included
// ------------------------------------------------------------

import path from 'node:path';
import { createRequire } from 'node:module';
import { inflateRawSync } from 'node:zlib';
import { isColumnTitle } from '../src/utils/statementTable';

export type FileTextProblem = 'password' | 'wrong_password' | 'no_text' | 'unsupported' | 'broken';
export class FileTextError extends Error {
    readonly code: FileTextProblem;
    constructor(code: FileTextProblem, message: string) { super(message); this.code = code; }
}

const MAX_INFLATED = 60 * 1024 * 1024;
const startsWith = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);

export async function fileToText(data: Uint8Array, password?: string): Promise<string> {
    if (data.length === 0) throw new FileTextError('broken', '檔案是空的');
    if (startsWith(data, 0x25, 0x50, 0x44, 0x46)) return pdfToText(data, password);
    if (startsWith(data, 0x50, 0x4b, 0x03, 0x04)) return xlsxToText(Buffer.from(data));
    if (startsWith(data, 0xd0, 0xcf, 0x11, 0xe0)) throw new FileTextError('unsupported', '這是舊版 .xls 或有密碼的 Excel 檔，請用 Excel 或 Numbers 另存成 .xlsx 或 CSV 再試一次');
    const text = decodeText(data);
    return /<(table|html)[\s>]/i.test(text.slice(0, 5000)) ? htmlToText(text) : text;
}

export function decodeText(data: Uint8Array): string {
    if (startsWith(data, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(data);
    if (startsWith(data, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(data);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
        return new TextDecoder('big5').decode(data);
    }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescapeXml = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
// PDFs often hold the look-alike radical (⾏, ⼾) instead of the character itself
const cell = (s: string) => s.replace(/[\u2e80-\u2fdf]/g, c => c.normalize('NFKC')).replace(/\s+/g, ' ').trim();

export function htmlToText(html: string): string {
    const body = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    const lines: string[] = [];
    for (const [, row] of body.matchAll(/<tr[^>]*>([\s\S]*?)(?=<\/tr>|<tr[\s>]|$)/gi)) {
        const cells: string[] = [];
        for (const [, attrs, inner] of row.matchAll(/<t[dh]([^>]*)>([\s\S]*?)(?=<\/t[dh]>|<t[dh][\s>]|$)/gi)) {
            cells.push(cell(unescapeXml(inner.replace(/<[^>]+>/g, ' '))));
            // A merged cell still takes its columns
            const span = Number(/colspan\s*=\s*["']?(\d+)/i.exec(attrs)?.[1] ?? 1);
            for (let i = 1; i < Math.min(span, 50); i++) cells.push('');
        }
        if (cells.some(Boolean)) lines.push(cells.join('\t'));
    }
    return lines.join('\n');
}

// ---------------- xlsx ----------------

function unzip(zip: Buffer): (name: string) => string | null {
    let end = zip.length - 22;
    while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new FileTextError('broken', '這個 Excel 檔打不開，可能沒有下載完整');
    const entries = new Map<string, { offset: number; size: number; method: number }>();
    let at = zip.readUInt32LE(end + 16);
    for (let i = zip.readUInt16LE(end + 10); i > 0 && at + 46 <= zip.length && zip.readUInt32LE(at) === 0x02014b50; i--) {
        const nameLength = zip.readUInt16LE(at + 28);
        entries.set(zip.toString('utf8', at + 46, at + 46 + nameLength), { offset: zip.readUInt32LE(at + 42), size: zip.readUInt32LE(at + 20), method: zip.readUInt16LE(at + 10) });
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return name => {
        const e = entries.get(name);
        if (!e) return null;
        const start = e.offset + 30 + zip.readUInt16LE(e.offset + 26) + zip.readUInt16LE(e.offset + 28);
        const raw = zip.subarray(start, start + e.size);
        return (e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MAX_INFLATED })).toString('utf8');
    };
}

const columnIndex = (ref: string) => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const plainText = (xml: string) => unescapeXml([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));

/** Which cell styles show a number as a date. */
function dateStyles(styles: string): Set<number> {
    const custom = new Map([...styles.matchAll(/<numFmt\s[^>]*?>/g)].map(([tag]) => [
        Number(/numFmtId="(\d+)"/.exec(tag)?.[1]), unescapeXml(/formatCode="([^"]*)"/.exec(tag)?.[1] ?? ''),
    ]));
    const out = new Set<number>();
    const xfs = /<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '';
    [...xfs.matchAll(/<xf\s[^>]*?>/g)].forEach(([tag], i) => {
        const id = Number(/numFmtId="(\d+)"/.exec(tag)?.[1] ?? 0);
        const code = custom.get(id)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
        if (code !== undefined ? /[ymd]/i.test(code) && !/[#0]/.test(code.replace(/0+$/, '')) : (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) out.add(i);
    });
    return out;
}

export function xlsxToText(file: Buffer): string {
    const read = unzip(file);
    const workbook = read('xl/workbook.xml');
    if (workbook === null) throw new FileTextError('unsupported', '不認得這個檔案，請用 CSV、Excel（.xlsx）或 PDF');
    const shared = [...(read('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => plainText(m[1]));
    const dates = dateStyles(read('xl/styles.xml') ?? '');
    const epoch = /date1904="(1|true)"/.test(workbook) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const targets = new Map([...(read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*?>/g)].map(([tag]) => [
        /\bId="([^"]+)"/.exec(tag)?.[1], /Target="([^"]+)"/.exec(tag)?.[1] ?? '',
    ]));
    const sheets: string[] = [];
    for (const [tag] of workbook.matchAll(/<sheet\s[^>]*?>/g)) {
        if (/state="(veryH|h)idden"/.test(tag)) continue;
        const target = targets.get(/r:id="([^"]+)"/.exec(tag)?.[1]);
        const xml = target ? read(target.startsWith('/') ? target.slice(1) : `xl/${target}`) : null;
        if (!xml) continue;
        const lines: string[] = [];
        for (const [, row] of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
            const cells: string[] = [];
            for (const [, attrs, inner = ''] of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const value = unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '');
                const type = /\bt="(\w+)"/.exec(attrs)?.[1];
                const style = Number(/\bs="(\d+)"/.exec(attrs)?.[1] ?? -1);
                let text = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? plainText(inner) : value;
                if (!type && value !== '' && dates.has(style) && Number(value) > 1) text = new Date(epoch + Number(value) * 86400_000).toISOString().slice(0, 10);
                // Binary fractions as Excel stores them: 0.30000000000000004
                else if (!type && /\.\d{10,}/.test(value)) text = String(Number(Number(value).toPrecision(12)));
                const at = Math.min(columnIndex(/\br="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? '') , 200);
                while (cells.length < at) cells.push('');
                cells.push(cell(text));
            }
            if (cells.some(Boolean)) lines.push(cells.join('\t'));
        }
        if (lines.length > 0) sheets.push(lines.join('\n'));
    }
    return sheets.join('\n\n');
}

// ---------------- pdf ----------------

export interface PlacedText { text: string; x: number; y: number; width: number; height: number }
interface PlacedCell { text: string; x0: number; x1: number }

/** Text pieces of one page → rows of cells, columns lined up under the last header row. */
export function layoutRows(pieces: PlacedText[], header: PlacedCell[] | null = null): { lines: string[]; header: PlacedCell[] | null } {
    const rows: { y: number; height: number; items: PlacedText[] }[] = [];
    for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
        if (!p.text.trim()) continue;
        const row = rows.at(-1);
        if (row && Math.abs(row.y - p.y) < Math.max(row.height, p.height) * 0.5) row.items.push(p);
        else rows.push({ y: p.y, height: p.height || 10, items: [p] });
    }
    const lines: string[] = [];
    for (const row of rows) {
        const cells: PlacedCell[] = [];
        for (const p of row.items.sort((a, b) => a.x - b.x)) {
            const last = cells.at(-1);
            const gap = last ? p.x - last.x1 : Infinity;
            // Letters of one word sit closer than half a character
            if (last && gap < row.height * 0.6) { last.text += (gap > row.height * 0.2 ? ' ' : '') + p.text; last.x1 = Math.max(last.x1, p.x + p.width); }
            else cells.push({ text: p.text, x0: p.x, x1: p.x + p.width });
        }
        cells.forEach(c => { c.text = cell(c.text); });
        if (cells.filter(c => isColumnTitle(c.text)).length >= 3) {
            header = cells;
            lines.push(cells.map(c => c.text).join('\t'));
        } else if (header && cells.length >= 2) {
            const slots = header.map(() => [] as string[]);
            for (const c of cells) {
                // Left-aligned text and right-aligned numbers both end up nearest to their own title
                const distance = (h: PlacedCell) => (c.x1 >= h.x0 && c.x0 <= h.x1 ? 0 : Math.min(Math.abs(c.x0 - h.x1), Math.abs(h.x0 - c.x1)))
                    + Math.min(Math.abs(c.x0 - h.x0), Math.abs(c.x1 - h.x1), Math.abs((c.x0 + c.x1 - h.x0 - h.x1) / 2)) / 1000;
                const best = header.reduce((b, h, i) => (distance(h) < distance(header![b]) ? i : b), 0);
                slots[best].push(c.text);
            }
            lines.push(slots.map(s => s.join(' ')).join('\t'));
        } else lines.push(cells.map(c => c.text).join('\t'));
    }
    return { lines, header };
}

async function pdfToText(data: Uint8Array, password?: string): Promise<string> {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    const task = getDocument({
        data: new Uint8Array(data), // pdf.js takes the buffer over
        ...(password ? { password } : {}),
        // Chinese PDFs often name their fonts without embedding them
        cMapUrl: `${root}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${root}/standard_fonts/`,
        verbosity: 0,
    });
    try {
        const doc = await task.promise;
        const lines: string[] = [];
        let header: PlacedCell[] | null = null;
        for (let n = 1; n <= Math.min(doc.numPages, 200); n++) {
            const content = await (await doc.getPage(n)).getTextContent();
            const pieces = content.items.flatMap(i => ('str' in i ? [{ text: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height || Math.abs(i.transform[3]) }] : []));
            const page = layoutRows(pieces, header);
            header = page.header;
            lines.push(...page.lines);
        }
        if (lines.join('').length < 20) throw new FileTextError('no_text', '這個 PDF 是掃描圖片，沒有文字。請改用截圖或照片，或從網路銀行下載 CSV');
        return lines.join('\n');
    } catch (error) {
        if (error instanceof FileTextError) throw error;
        const e = error as { name?: string; code?: number };
        if (e.name === 'PasswordException') {
            throw e.code === 2 ? new FileTextError('wrong_password', '密碼不正確') : new FileTextError('password', '這個 PDF 有密碼保護');
        }
        throw new FileTextError('broken', '這個 PDF 打不開，可能沒有下載完整');
    } finally {
        await task.destroy().catch(() => {});
    }
}
