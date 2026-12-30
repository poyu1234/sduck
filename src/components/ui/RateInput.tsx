import React, { useState } from 'react';

/**
 * Number field with a local draft: it can be cleared while typing, and only
 * a valid positive number is committed (on blur or Enter).
 */
export const RateInput: React.FC<{
    value: number;
    step: string;
    onCommit: (v: number) => void;
    label: string;
    allowZero?: boolean;
    className?: string;
}> = ({ value, step, onCommit, label, allowZero = false, className = 'w-24' }) => {
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        if (draft !== null) {
            const v = parseFloat(draft);
            if (Number.isFinite(v) && (v > 0 || (allowZero && v === 0))) onCommit(v);
        }
        setDraft(null);
    };
    return (
        <input
            type="number"
            inputMode="decimal"
            step={step}
            aria-label={label}
            value={draft ?? Number(value.toFixed(4))}
            onChange={e => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(null); }}
            className={`h-9 px-2.5 text-right text-sm tabular-nums rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${className}`}
        />
    );
};
