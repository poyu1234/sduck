import React, { useId, useRef } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
    label?: string;
    error?: string;
    hint?: string;
}

export const Input: React.FC<InputProps> = ({ label, error, hint, className = '', ...props }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const autoId = useId();
    const id = props.id ?? autoId;
    const isNumber = props.type === 'number';

    const step = (dir: 1 | -1) => {
        const el = inputRef.current;
        if (!el || props.disabled) return;
        try {
            if (dir === 1) el.stepUp();
            else el.stepDown();
        } catch {
            return;
        }
        // stepUp/stepDown bypass React's value tracking; dispatching an input
        // event makes the controlled onChange fire with the new value.
        el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const inputEl = (
        <input
            ref={inputRef}
            className={`w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-2 text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50 ${isNumber ? 'pr-7 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none' : ''
                } ${error ? 'border-red-500 focus:ring-red-500' : ''
                } ${className}`}
            {...props}
            id={id}
            aria-invalid={error ? true : props['aria-invalid']}
        />
    );

    return (
        <div className="w-full">
            {label && (
                <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    {label}
                </label>
            )}
            {isNumber ? (
                <div className="relative">
                    {inputEl}
                    <div className="absolute inset-y-0 right-0 flex flex-col justify-center pr-1">
                        <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => step(1)}
                            disabled={props.disabled}
                            className="flex items-center justify-center h-1/2 px-0.5 text-gray-500 dark:text-gray-400 hover:text-blue-500 dark:hover:text-blue-400 disabled:opacity-40 disabled:pointer-events-none"
                            aria-label="增加"
                        >
                            <ChevronUp size={12} />
                        </button>
                        <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => step(-1)}
                            disabled={props.disabled}
                            className="flex items-center justify-center h-1/2 px-0.5 text-gray-500 dark:text-gray-400 hover:text-blue-500 dark:hover:text-blue-400 disabled:opacity-40 disabled:pointer-events-none"
                            aria-label="減少"
                        >
                            <ChevronDown size={12} />
                        </button>
                    </div>
                </div>
            ) : inputEl}
            {hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
            {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
        </div>
    );
};
