// ------------------------------------------------------------
// Minimal Markdown parser for AI-generated text: headings, bold,
// bullet / numbered lists and paragraphs. Produces plain data so
// the renderer can build React nodes (no innerHTML).
// ------------------------------------------------------------

export interface Inline {
    text: string;
    bold: boolean;
}

export type Block =
    | { type: 'heading'; level: 1 | 2 | 3; content: Inline[] }
    | { type: 'list'; ordered: boolean; items: Inline[][] }
    | { type: 'paragraph'; lines: Inline[][] };

export function parseInline(text: string): Inline[] {
    const out: Inline[] = [];
    const re = /\*\*(.+?)\*\*|__(.+?)__/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) out.push({ text: text.slice(last, m.index), bold: false });
        out.push({ text: m[1] ?? m[2], bold: true });
        last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), bold: false });
    return out.filter(i => i.text.length > 0);
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;

export function parseMarkdownBlocks(text: string): Block[] {
    const blocks: Block[] = [];
    let paragraph: Inline[][] | null = null;
    let list: { ordered: boolean; items: Inline[][] } | null = null;

    const flush = () => {
        if (paragraph) blocks.push({ type: 'paragraph', lines: paragraph });
        if (list) blocks.push({ type: 'list', ...list });
        paragraph = null;
        list = null;
    };

    for (const raw of (text ?? '').replace(/\r\n/g, '\n').split('\n')) {
        const line = raw.trimEnd();
        if (line.trim() === '' || /^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
            flush();
            continue;
        }

        const heading = line.match(HEADING);
        if (heading) {
            flush();
            const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
            blocks.push({ type: 'heading', level, content: parseInline(heading[2].replace(/\s+#+\s*$/, '')) });
            continue;
        }

        const bullet = line.match(BULLET);
        const ordered = bullet ? null : line.match(ORDERED);
        if (bullet || ordered) {
            const isOrdered = !!ordered;
            if (paragraph || (list && list.ordered !== isOrdered)) flush();
            if (!list) list = { ordered: isOrdered, items: [] };
            list.items.push(parseInline((bullet ?? ordered)![1]));
            continue;
        }

        // A plain line right after a list item continues that item
        if (list && /^\s{2,}/.test(raw)) {
            list.items[list.items.length - 1].push({ text: ` ${line.trim()}`, bold: false });
            continue;
        }

        if (list) flush();
        if (!paragraph) paragraph = [];
        paragraph.push(parseInline(line));
    }
    flush();
    return blocks;
}

/** A SKILL.md body without its YAML frontmatter. */
export function stripFrontmatter(markdown: string): string {
    return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}
