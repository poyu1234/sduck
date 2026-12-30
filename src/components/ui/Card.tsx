import React from 'react';

interface CardProps {
    children: React.ReactNode;
    className?: string;
    /** Replaces the default padding of the body (e.g. "p-0" for a full-bleed table) */
    bodyClassName?: string;
    title?: React.ReactNode;
    action?: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({ children, className = '', bodyClassName, title, action }) => (
    <section className={`bg-white dark:bg-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-700/70 overflow-hidden ${className}`}>
        {(title || action) && (
            <div className="px-4 sm:px-5 pt-4 flex flex-wrap justify-between items-center gap-x-4 gap-y-2">
                {title && <h2 className="text-[15px] font-semibold text-gray-900 dark:text-white">{title}</h2>}
                {action && <div className="ml-auto">{action}</div>}
            </div>
        )}
        <div className={bodyClassName ?? `px-4 sm:px-5 pb-5 ${title || action ? 'pt-3.5' : 'pt-4 sm:pt-5'}`}>
            {children}
        </div>
    </section>
);
