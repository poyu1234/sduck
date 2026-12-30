import React, { useState } from 'react';
import { usePrivacy } from '../../hooks/usePrivacy';

/** One currency's cash: click to edit, or read-only without `onChange`. */
export const CashInput: React.FC<{ label: string; value: number; onChange?: (v: number) => void }> = ({ label, value, onChange }) => {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value.toString());
    const amounts = usePrivacy();

    const handleStartEdit = () => {
        // Editing would reveal the number; turn "hide amounts" off first
        if (amounts.hidden) return;
        setDraft(value.toString());
        setEditing(true);
    };

    const handleConfirm = () => {
        const parsed = parseFloat(draft);
        if (!isNaN(parsed) && parsed >= 0) {
            onChange?.(parsed);
        }
        setEditing(false);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') handleConfirm();
        if (e.key === 'Escape') setEditing(false);
    };

    if (!onChange) {
        return (
            <div className="flex items-center gap-1.5 w-full">
                <span className="text-sm font-medium text-gray-500 dark:text-gray-400 w-10">{label}</span>
                <span className="flex-1 text-right text-sm font-medium text-gray-700 dark:text-gray-300">{amounts.qty(value, 2)}</span>
            </div>
        );
    }

    if (editing) {
        return (
            <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-gray-500 dark:text-gray-400 w-10">{label}</span>
                <input
                    type="number"
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                    onBlur={handleConfirm}
                    onKeyDown={handleKeyDown}
                    autoFocus
                    className="flex-1 w-full text-right text-sm px-2 py-1 rounded border border-blue-400 dark:border-blue-500 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
            </div>
        );
    }

    return (
        <button
            onClick={handleStartEdit}
            className={`flex items-center gap-1.5 w-full group ${amounts.hidden ? 'cursor-default' : 'cursor-pointer'}`}
            title={amounts.hidden ? '隱藏金額中，關閉後才能編輯' : `點擊編輯 ${label} 現金`}
        >
            <span className="text-sm font-medium text-gray-500 dark:text-gray-400 w-10">{label}</span>
            <span className={`flex-1 text-right text-sm font-medium text-gray-700 dark:text-gray-300 transition-colors ${amounts.hidden ? '' : 'group-hover:text-blue-600 dark:group-hover:text-blue-400'}`}>
                {amounts.qty(value, 2)}
            </span>
        </button>
    );
};
