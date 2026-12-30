import React from 'react';
import { parseMarkdownBlocks, type Inline } from '../../utils/markdown';

const renderInline = (parts: Inline[]) =>
    parts.map((p, i) => (p.bold ? <strong key={i} className="font-semibold">{p.text}</strong> : <React.Fragment key={i}>{p.text}</React.Fragment>));

const HEADING_CLASS = {
    1: 'text-base font-bold',
    2: 'text-base font-bold',
    3: 'text-sm font-semibold',
} as const;

/** Renders AI output (headings, bold, lists) as React nodes — no innerHTML. */
export const MarkdownText: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
    const blocks = React.useMemo(() => parseMarkdownBlocks(text), [text]);
    return (
        <div className={`space-y-1.5 break-words ${className}`}>
            {blocks.map((b, i) => {
                if (b.type === 'heading') {
                    return <div key={i} className={`${HEADING_CLASS[b.level]} ${i > 0 ? 'pt-1' : ''}`}>{renderInline(b.content)}</div>;
                }
                if (b.type === 'list') {
                    const ListTag = b.ordered ? 'ol' : 'ul';
                    return (
                        <ListTag key={i} className={`${b.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-0.5`}>
                            {b.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}
                        </ListTag>
                    );
                }
                return (
                    <p key={i}>
                        {b.lines.map((line, j) => (
                            <React.Fragment key={j}>
                                {j > 0 && <br />}
                                {renderInline(line)}
                            </React.Fragment>
                        ))}
                    </p>
                );
            })}
        </div>
    );
};
