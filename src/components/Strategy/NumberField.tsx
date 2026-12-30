import React, { useId, useState } from 'react';

/**
 * A number the user types, committed on blur or Enter so a half-typed value
 * never reaches the calculation. `scale` 100 shows a fraction as percent.
 */
export const NumberField: React.FC<{
    value: number;
    onCommit: (v: number) => void;
    label?: string;
    /** Accessible name when no visible label is given */
    ariaLabel?: string;
    suffix?: string;
    scale?: number;
    min?: number;
    max?: number;
    digits?: number;
    className?: string;
}> = ({ value, onCommit, label, ariaLabel, suffix, scale = 1, min = -Infinity, max = Infinity, digits = 1, className = '' }) => {
    const id = useId();
    const [draft, setDraft] = useState<string | null>(null);
    const shown = (value * scale).toLocaleString('en-US', { maximumFractionDigits: digits });
    const commit = () => {
        if (draft === null) return;
        const n = Number(draft.replace(/[,\s%]/g, ''));
        setDraft(null);
        if (draft.trim() !== '' && Number.isFinite(n)) onCommit(Math.min(max, Math.max(min, n / scale)));
    };
    return (
        <div className={className}>
            {label && <label htmlFor={id} className="block text-xs text-gray-600 dark:text-gray-300 mb-1">{label}</label>}
            <div className="flex items-center rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 focus-within:ring-2 focus-within:ring-blue-500">
                <input
                    id={id} aria-label={label ? undefined : ariaLabel} inputMode="decimal" value={draft ?? shown}
                    onFocus={e => { setDraft(shown.replace(/,/g, '')); const el = e.target; setTimeout(() => el.select()); }}
                    onChange={e => setDraft(e.target.value)}
                    onBlur={commit}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(null); }}
                    className="w-full min-w-0 h-8 px-2 text-sm text-right tabular-nums bg-transparent outline-none focus-visible:outline-none"
                />
                {suffix && <span className="pr-2 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{suffix}</span>}
            </div>
        </div>
    );
};
