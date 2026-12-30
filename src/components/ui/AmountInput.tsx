import React, { useId, useState } from 'react';
import { Input } from './Input';
import { amountText, evaluateAmount, isExpression } from '../../utils/amountExpr';
import { notify } from '../../utils/notify';

interface AmountInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'type' | 'min'> {
    /** Always a plain number as text, or '' */
    value: string;
    /** Gets the worked-out number while typing, '' when there is none */
    onChange: (value: string) => void;
    /** Leaving the field, or Enter: the final value */
    onCommit?: (value: string) => void;
    /** Decimals a result is rounded to (the currency's) */
    digits?: number;
    label?: string;
    hint?: string;
    /** Only the input with `className`, sized by `boxClassName` (rows that bring their own look) */
    bare?: boolean;
    boxClassName?: string;
}

/**
 * Amount field that also takes arithmetic (120+85*2). The result shows below
 * while typing and replaces the expression on Enter or when leaving; one that
 * can't be worked out goes back to the value before the edit, so what is
 * stored is always the number on screen.
 */
export const AmountInput: React.FC<AmountInputProps> = ({ value, onChange, onCommit, digits = 2, label, hint, bare, boxClassName = '', className = '', ...props }) => {
    const [edit, setEdit] = useState<{ text: string; stored: string; before: string } | null>(null);
    const resultId = useId();
    // A value set from outside meanwhile (form reset) wins over the text being typed
    const draft = edit && edit.stored === value ? edit : null;
    const text = draft?.text ?? value;
    const typing = draft !== null && text.trim() !== '';
    const failed = typing && evaluateAmount(text) === null;

    const type = (next: string) => {
        const stored = amountText(next, digits);
        setEdit({ text: next, stored, before: draft?.before ?? value });
        if (stored !== value) onChange(stored);
    };
    /** Swaps the text for its value; returns it */
    const settle = (): string => {
        setEdit(null);
        if (!draft || !failed) return value;
        if (text.trim() !== '-') notify(`「${text.trim()}」算不出金額，已還原`, { kind: 'warning' });
        if (draft.before !== value) onChange(draft.before);
        return draft.before;
    };

    const inputProps = {
        title: '可以輸入算式，例如 120+85*2',
        autoComplete: 'off',
        ...props,
        className,
        // Not inputMode="decimal": that keypad has no operators
        type: 'text',
        value: text,
        'aria-invalid': failed ? true : undefined,
        'aria-describedby': draft && isExpression(text) ? resultId : undefined,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => type(e.target.value),
        onBlur: () => { const v = settle(); onCommit?.(v); },
        onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
            // Enter that only confirms an input method's text
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
                if (onCommit) e.currentTarget.blur();
                else settle();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                type(String(Number(((parseFloat(value) || 0) + (e.key === 'ArrowUp' ? 1 : -1)).toPrecision(12))));
            }
        },
    };

    return (
        <div className={`relative ${boxClassName}`}>
            {bare ? <input {...inputProps} /> : <Input label={label} hint={hint} {...inputProps} />}
            {draft && isExpression(text) && (
                <div id={resultId} role="status" className={`absolute right-0 top-full mt-1 z-20 px-2 py-0.5 rounded-md text-xs tabular-nums whitespace-nowrap shadow-md pointer-events-none ${failed ? 'bg-red-600 text-white' : 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'}`}>
                    {failed ? '算不出金額' : `= ${Number(value).toLocaleString(undefined, { maximumFractionDigits: 12 })}`}
                </div>
            )}
        </div>
    );
};
