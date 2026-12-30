import { describe, it, expect } from 'vitest';
import { parseInline, parseMarkdownBlocks } from './markdown';

describe('parseInline', () => {
    it('splits bold segments', () => {
        expect(parseInline('a **b** c')).toEqual([
            { text: 'a ', bold: false }, { text: 'b', bold: true }, { text: ' c', bold: false },
        ]);
    });

    it('leaves unmatched markers as text', () => {
        expect(parseInline('5 * 3 = 15')).toEqual([{ text: '5 * 3 = 15', bold: false }]);
    });
});

describe('parseMarkdownBlocks', () => {
    it('parses headings, lists and paragraphs', () => {
        const blocks = parseMarkdownBlocks('## 週報\n\n### 績效\n- 淨值 **上升**\n- 現金持平\n\n下期觀察\n第二行\n1. 一\n2. 二');
        expect(blocks.map(b => b.type)).toEqual(['heading', 'heading', 'list', 'paragraph', 'list']);
        expect(blocks[0]).toMatchObject({ level: 2, content: [{ text: '週報', bold: false }] });
        expect(blocks[2]).toMatchObject({ ordered: false });
        if (blocks[2].type === 'list') expect(blocks[2].items[0][1]).toEqual({ text: '上升', bold: true });
        if (blocks[3].type === 'paragraph') expect(blocks[3].lines).toHaveLength(2);
        expect(blocks[4]).toMatchObject({ ordered: true });
    });

    it('caps heading depth at 3 and ignores horizontal rules', () => {
        const blocks = parseMarkdownBlocks('#### deep\n---\ntext');
        expect(blocks[0]).toMatchObject({ type: 'heading', level: 3 });
        expect(blocks).toHaveLength(2);
    });

    it('handles empty input', () => {
        expect(parseMarkdownBlocks('')).toEqual([]);
    });
});
