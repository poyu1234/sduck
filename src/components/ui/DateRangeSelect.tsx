import React from 'react';
import { Input } from './Input';
import { localISODate } from '../../utils/format';

interface DateRangeSelectProps {
    startDate: string;
    endDate: string;
    onChange: (start: string, end: string) => void;
    className?: string;
}

export const DateRangeSelect: React.FC<DateRangeSelectProps> = ({ startDate, endDate, onChange, className = '' }) => {
    const handlePreset = (range: '1M' | '3M' | '6M' | 'YTD' | '1Y') => {
        const end = new Date();
        const start = new Date();

        switch (range) {
            case '1M': start.setMonth(end.getMonth() - 1); break;
            case '3M': start.setMonth(end.getMonth() - 3); break;
            case '6M': start.setMonth(end.getMonth() - 6); break;
            case '1Y': start.setFullYear(end.getFullYear() - 1); break;
            case 'YTD': start.setMonth(0, 1); break;
        }

        onChange(localISODate(start), localISODate(end));
    };

    return (
        <div className={`flex flex-col gap-2 ${className}`}>
            <div className="flex flex-wrap gap-1">
                {(['1M', '3M', '6M', 'YTD', '1Y'] as const).map(range => (
                    <button
                        key={range}
                        onClick={() => handlePreset(range)}
                        className="px-2 py-1 text-xs font-medium bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded text-gray-700 dark:text-gray-300 transition-colors"
                    >
                        {range}
                    </button>
                ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
                <Input
                    type="date"
                    value={startDate}
                    onChange={(e) => onChange(e.target.value, endDate)}
                    label="開始"
                />
                <Input
                    type="date"
                    value={endDate}
                    onChange={(e) => onChange(startDate, e.target.value)}
                    label="結束"
                />
            </div>
        </div>
    );
};
