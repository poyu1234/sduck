// ------------------------------------------------------------
// Plain-textarea editing helpers for the chat input: newline with
// list continuation, and toggling bullet / numbered lists on the
// selected lines. Pure (value + selection in, value + selection out)
// so they're testable without a DOM.
// ------------------------------------------------------------

export interface TextEdit {
    value: string;
    selectionStart: number;
    selectionEnd: number;
}

const LIST_ITEM = /^(\s*)(?:([-*•])|(\d+)([.)]))\s+(.*)$/;

const lineStartOf = (value: string, pos: number) => value.lastIndexOf('\n', pos - 1) + 1;
const lineEndOf = (value: string, pos: number) => {
    const nl = value.indexOf('\n', pos);
    return nl === -1 ? value.length : nl;
};

/**
 * Insert a line break at the cursor (replacing any selection). On a list
 * line the next line gets the same marker (numbers increment); on an
 * empty list item the marker is removed instead, ending the list.
 */
export function insertNewline(value: string, start: number, end: number = start): TextEdit {
    const lineStart = lineStartOf(value, start);
    const line = value.slice(lineStart, lineEndOf(value, start));
    const match = line.match(LIST_ITEM);

    if (match && start === end) {
        const [, indent, bullet, num, delim, content] = match;
        if (content.trim() === '' && start >= lineStart + line.length - content.length) {
            // Enter on an empty item: drop the marker, stay on this line
            const next = value.slice(0, lineStart) + value.slice(lineStart + line.length);
            return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
        }
        const marker = bullet ? `${bullet} ` : `${Number(num) + 1}${delim} `;
        const insert = `\n${indent}${marker}`;
        const next = value.slice(0, start) + insert + value.slice(end);
        return { value: next, selectionStart: start + insert.length, selectionEnd: start + insert.length };
    }

    const next = value.slice(0, start) + '\n' + value.slice(end);
    return { value: next, selectionStart: start + 1, selectionEnd: start + 1 };
}

/**
 * Turn the lines touched by the selection into a bullet ("- ") or
 * numbered ("1. ", "2. ", …) list, or back to plain lines when they
 * already all are that kind of list. Blank lines are left alone.
 */
export function toggleList(value: string, start: number, end: number, kind: 'bullet' | 'number'): TextEdit {
    const blockStart = lineStartOf(value, start);
    const blockEnd = lineEndOf(value, Math.max(start, end - (end > start && value[end - 1] === '\n' ? 1 : 0)));
    const lines = value.slice(blockStart, blockEnd).split('\n');

    const isKind = (line: string) => {
        const m = line.match(LIST_ITEM);
        return !!m && (kind === 'bullet' ? !!m[2] : !!m[3]);
    };
    const nonBlank = lines.filter(l => l.trim() !== '');
    const removing = nonBlank.length > 0 && nonBlank.every(isKind);

    let n = 0;
    const out = lines.map(line => {
        if (line.trim() === '') return line;
        const m = line.match(LIST_ITEM);
        const indent = m ? m[1] : (line.match(/^\s*/)?.[0] ?? '');
        const content = m ? m[5] : line.slice(indent.length);
        if (removing) return indent + content;
        n += 1;
        return `${indent}${kind === 'bullet' ? '- ' : `${n}. `}${content}`;
    });

    const replaced = out.join('\n');
    const next = value.slice(0, blockStart) + replaced + value.slice(blockEnd);
    // Collapsed cursor: keep it at the end of its line; a selection covers the block
    if (start === end) {
        const cursor = blockStart + replaced.length;
        return { value: next, selectionStart: cursor, selectionEnd: cursor };
    }
    return { value: next, selectionStart: blockStart, selectionEnd: blockStart + replaced.length };
}
