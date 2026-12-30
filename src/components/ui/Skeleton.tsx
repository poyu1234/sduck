import React from 'react';

/** A placeholder the size of what is loading. */
export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
    <div aria-hidden="true" className={`rounded-lg bg-gray-200/70 dark:bg-gray-700/50 animate-shimmer ${className}`} />
);

/** Stands in for a page whose code is still loading. */
export const PageSkeleton: React.FC = () => (
    <div className="space-y-6" role="status" aria-label="頁面載入中">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-52 rounded-xl" />
    </div>
);
