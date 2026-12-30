import React from 'react';

interface ProgressBarProps {
    done: number;
    total: number;
    label?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({ done, total, label }) => {
    const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
    return (
        <div className="flex flex-col items-center gap-2 w-full">
            {label && <span className="text-sm text-gray-500 dark:text-gray-400">{label}</span>}
            <div className="w-full max-w-64 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                    className="h-full bg-blue-500 rounded-full transition-all duration-300"
                    style={{ width: `${pct}%` }}
                />
            </div>
        </div>
    );
};
