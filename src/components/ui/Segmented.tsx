import React from 'react';

/** One choice out of a few, as joined buttons. */
export function Segmented<T extends string>({ value, options, onChange, label, size = 'sm', className = '' }: {
    value: T;
    options: readonly { value: T; label: React.ReactNode; title?: string }[];
    onChange: (value: T) => void;
    /** What is being chosen, for screen readers */
    label: string;
    size?: 'sm' | 'md';
    className?: string;
}) {
    return (
        <div role="group" aria-label={label} className={`inline-flex gap-0.5 rounded-lg bg-gray-100 dark:bg-gray-900/60 p-0.5 ${className}`}>
            {options.map(o => (
                <button
                    key={o.value}
                    type="button"
                    title={o.title}
                    aria-pressed={value === o.value}
                    onClick={() => onChange(o.value)}
                    className={`rounded-md whitespace-nowrap transition-colors ${size === 'md' ? 'px-3 py-1.5 text-sm' : 'px-2.5 py-1 text-xs'} ${value === o.value
                        ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white font-semibold shadow-sm'
                        : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}`}
                >
                    {o.label}
                </button>
            ))}
        </div>
    );
}
