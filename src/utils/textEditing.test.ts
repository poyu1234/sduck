import { describe, it, expect } from 'vitest';
import { insertNewline, toggleList } from './textEditing';

/** Apply at a cursor written as "|" in the text. */
const at = (text: string) => ({ value: text.replace('|', ''), pos: text.indexOf('|') });
const show = (r: { value: string; selectionStart: number }) => r.value.slice(0, r.selectionStart) + '|' + r.value.slice(r.selectionStart);

describe('insertNewline', () => {
    it('inserts a plain line break', () => {
        const { value, pos } = at('問題一|');
        expect(show(insertNewline(value, pos))).toBe('問題一\n|');
    });

    it('continues bullet and numbered lists', () => {
        let r = at('- 台積電|');
        expect(show(insertNewline(r.value, r.pos))).toBe('- 台積電\n- |');
        r = at('  2. 美股|');
        expect(show(insertNewline(r.value, r.pos))).toBe('  2. 美股\n  3. |');
    });

    it('ends the list on an empty item', () => {
        const { value, pos } = at('- 台積電\n- |');
        expect(show(insertNewline(value, pos))).toBe('- 台積電\n|');
    });

    it('replaces a selection', () => {
        expect(insertNewline('abcdef', 2, 4).value).toBe('ab\nef');
    });
});

describe('toggleList', () => {
    it('bullets every selected non-blank line', () => {
        const text = '台積電\n\n美股';
        expect(toggleList(text, 0, text.length, 'bullet').value).toBe('- 台積電\n\n- 美股');
    });

    it('numbers lines and converts bullets to numbers', () => {
        const text = '- 台積電\n- 美股';
        expect(toggleList(text, 0, text.length, 'number').value).toBe('1. 台積電\n2. 美股');
    });

    it('removes the list when every line already has it', () => {
        const text = '1. 台積電\n2. 美股';
        expect(toggleList(text, 0, text.length, 'number').value).toBe('台積電\n美股');
    });

    it('works on the cursor line only when nothing is selected', () => {
        const { value, pos } = at('第一行\n第二|行');
        const r = toggleList(value, pos, pos, 'bullet');
        expect(show(r)).toBe('第一行\n- 第二行|');
    });
});
