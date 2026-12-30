import React, { useEffect, useRef, useState } from 'react';

/** A button that opens a small panel under it; Escape or a click elsewhere closes it. */
export const Popover: React.FC<{
    /** Contents of the button */
    label: React.ReactNode;
    title: string;
    className?: string;
    panelClassName?: string;
    children: React.ReactNode | ((close: () => void) => React.ReactNode);
}> = ({ label, title, className = '', panelClassName = 'w-64', children }) => {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            setOpen(false);
            button.current?.focus();
        };
        document.addEventListener('pointerdown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    return (
        <div ref={root} className="relative">
            <button ref={button} type="button" title={title} aria-label={title} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(o => !o)} className={className}>
                {label}
            </button>
            {open && (
                <div role="dialog" aria-label={title} className={`absolute right-0 top-full mt-2 z-50 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-pop p-3 animate-fade-in-down ${panelClassName}`}>
                    {typeof children === 'function' ? children(() => setOpen(false)) : children}
                </div>
            )}
        </div>
    );
};
