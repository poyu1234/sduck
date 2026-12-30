import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { OPEN_PALETTE_EVENT } from './nav';
import { rankCommands, type Command } from '../../utils/commandSearch';

const GROUP_LIMIT = 8;

/**
 * ⌘K / Ctrl+K: jump to any page of either mode, a holding's details, or run
 * an action. Also the phone's 更多 menu, so an empty query lists the pages.
 */
export const CommandPalette: React.FC<{ commands: Command[] }> = ({ commands }) => {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const composing = useRef(false);
    const returnTo = useRef<HTMLElement | null>(null);
    const list = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const show = () => {
            returnTo.current = document.activeElement as HTMLElement | null;
            setQuery('');
            setIndex(0);
            setOpen(true);
        };
        const onKey = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                show();
            }
        };
        window.addEventListener(OPEN_PALETTE_EVENT, show);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener(OPEN_PALETTE_EVENT, show);
            window.removeEventListener('keydown', onKey);
        };
    }, []);

    const results = useMemo(() => (open ? rankCommands(commands, query, GROUP_LIMIT) : []), [open, commands, query]);
    useEffect(() => {
        list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }, [index, results]);

    if (!open) return null;

    const close = () => { setOpen(false); returnTo.current?.focus?.(); };
    const run = (c: Command | undefined) => { if (c) { close(); c.run(); } };
    const onKeyDown = (e: React.KeyboardEvent) => {
        // Enter also confirms Chinese input; never act on it then
        if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(i + 1, results.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); run(results[index]); }
        else if (e.key === 'Tab') e.preventDefault(); // the field keeps the focus; arrows move the choice
    };

    return (
        <div className="fixed inset-0 z-[70] flex justify-center items-start p-3 pt-[12vh]" role="dialog" aria-modal="true" aria-label="快速前往">
            <div className="absolute inset-0 bg-gray-950/40" onClick={close} />
            <div className="relative w-full max-w-xl rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-pop overflow-hidden">
                <div className="flex items-center gap-3 px-4 border-b border-gray-200 dark:border-gray-700">
                    <Search size={18} className="text-gray-500 dark:text-gray-400 shrink-0" />
                    <input
                        autoFocus
                        value={query}
                        onChange={e => { setQuery(e.target.value); setIndex(0); }}
                        onKeyDown={onKeyDown}
                        onCompositionStart={() => { composing.current = true; }}
                        onCompositionEnd={() => { composing.current = false; }}
                        placeholder="輸入頁面、股票代號或動作"
                        aria-label="搜尋頁面、持股或動作"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls="palette-list"
                        aria-activedescendant={results[index] ? `palette-${results[index].id}` : undefined}
                        className="flex-1 min-w-0 h-14 bg-transparent text-base outline-none placeholder:text-gray-400"
                    />
                    <kbd className="hidden sm:block text-[11px] text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-600 rounded px-1.5 py-0.5">esc</kbd>
                </div>
                <div ref={list} id="palette-list" role="listbox" aria-label="結果" className="max-h-[52vh] overflow-y-auto p-2">
                    {results.map((c, i) => (
                        <React.Fragment key={c.id}>
                            {(i === 0 || results[i - 1].group !== c.group) && <div className="px-3 pt-2 pb-1 text-[11px] text-gray-500 dark:text-gray-400">{c.group}</div>}
                            <div
                                id={`palette-${c.id}`}
                                role="option"
                                aria-selected={i === index}
                                onPointerMove={() => setIndex(i)}
                                onClick={() => run(c)}
                                className={`flex items-center gap-3 px-3 h-10 rounded-lg cursor-pointer text-sm ${i === index ? 'bg-gray-100 dark:bg-gray-700' : ''}`}
                            >
                                {c.icon && <c.icon size={16} className="text-gray-500 dark:text-gray-400 shrink-0" />}
                                <span className="font-medium truncate">{c.label}</span>
                                {c.detail && <span className="text-xs text-gray-500 dark:text-gray-400 truncate">{c.detail}</span>}
                                {i === index && <CornerDownLeft size={14} className="ml-auto text-gray-500 dark:text-gray-400 shrink-0" />}
                            </div>
                        </React.Fragment>
                    ))}
                    {results.length === 0 && <div className="px-3 py-8 text-center text-sm text-gray-500">找不到「{query}」，試試頁面名稱或股票代號</div>}
                </div>
            </div>
        </div>
    );
};
