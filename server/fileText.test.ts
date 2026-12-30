import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeText, fileToText, htmlToText, layoutRows, xlsxToText } from './fileText';

const bytes = (s: string) => new TextEncoder().encode(s);

/** Just enough of a zip for the reader: local headers, central directory, end record. */
function zip(files: Record<string, string>): Buffer {
    const locals: Buffer[] = [], central: Buffer[] = [];
    let offset = 0;
    for (const [name, text] of Object.entries(files)) {
        const data = deflateRawSync(Buffer.from(text));
        const local = Buffer.alloc(30 + name.length);
        local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26); local.write(name, 30);
        const entry = Buffer.alloc(46 + name.length);
        entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42); entry.write(name, 46);
        locals.push(local, data); central.push(entry); offset += local.length + data.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

describe('statement files', () => {
    it('decodes UTF-8 and Big5', () => {
        expect(decodeText(bytes('日期,金額'))).toBe('日期,金額');
        expect(decodeText(new Uint8Array([0xa4, 0xe9, 0xb4, 0xc1]))).toBe('日期');
    });

    it('reads HTML dressed up as .xls, empty and merged cells in place', () => {
        expect(htmlToText('<table><tr><th>日期</th><th>支出</th><th>存入</th></tr><tr><td>7/1</td><td>&nbsp;</td><td><b>1,000</b></td></tr><tr><td colspan="2">合計</td><td>1,000</td></tr></table>'))
            .toBe('日期\t支出\t存入\n7/1\t\t1,000\n合計\t\t1,000');
    });

    it('reads .xlsx: shared strings, gaps, dates, visible sheets only', async () => {
        const file = zip({
            'xl/workbook.xml': '<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/><sheet name="B" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>',
            'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="worksheets/sheet2.xml" Id="rId2"/></Relationships>',
            'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="yyyy/mm/dd"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="4"/></cellXfs></styleSheet>',
            'xl/sharedStrings.xml': '<sst><si><t>日期</t></si><si><r><t>存</t></r><r><t>入 &amp; 出</t></r></si></sst>',
            'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>46204</v></c><c r="B2" s="1"/><c r="C2" s="2"><v>1234.5</v></c></row></sheetData></worksheet>',
            'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>9</v></c></row></sheetData></worksheet>',
        });
        expect(xlsxToText(file)).toBe('日期\t\t存入 & 出\n2026-07-01\t\t1234.5');
        expect(await fileToText(file)).toContain('2026-07-01');
    });

    it('says what to do with files it cannot read', async () => {
        await expect(fileToText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).rejects.toMatchObject({ code: 'unsupported' });
        await expect(fileToText(bytes('%PDF-1.4 cut off'))).rejects.toMatchObject({ code: 'broken' });
        await expect(fileToText(new Uint8Array())).rejects.toMatchObject({ code: 'broken' });
    });

    it('lines PDF text up under its titles', () => {
        const at = (text: string, x: number, y: number, width = text.length * 6) => ({ text, x, y, width, height: 10 });
        const { lines, header } = layoutRows([
            at('日期', 0, 100, 20), at('摘要', 100, 100, 20), at('支出', 200, 100, 20), at('存入', 300, 100, 20),
            at('7/1', 0, 80), at('轉', 100, 80, 10), at('帳', 110, 80, 10), at('1,000', 290, 80, 30),
        ]);
        expect(lines).toEqual(['日期\t摘要\t支出\t存入', '7/1\t轉帳\t\t1,000']);
        // The next page may not repeat them
        expect(layoutRows([at('7/2', 0, 100), at('50', 208, 100, 12)], header).lines).toEqual(['7/2\t\t50\t']);
    });
});
