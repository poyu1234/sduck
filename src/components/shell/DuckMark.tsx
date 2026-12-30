import React from 'react';

/** The app's mark: a drake mallard's head. The same drawing as public/duck.svg. */
export const DuckMark: React.FC<{ size?: number; className?: string }> = ({ size = 32, className = '' }) => (
    <svg viewBox="0 0 32 32" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden="true">
        <path d="M5 32c0-5.4 2.6-7.6 4.9-9.5h9.6C22.6 24.6 25 27.3 25 32Z" fill="#7d5340" />
        <path d="M9.6 24.2 10 14h10.1l.3 10.2c-3.2 1.4-7.5 1.4-10.8 0Z" fill="#1b6b50" />
        <path d="M9.5 21.3c3.3 1.5 7.7 1.5 10.9 0l.1 3c-3.2 1.5-7.8 1.5-11.1 0Z" fill="#f5f7f6" />
        <circle cx="14.5" cy="10.8" r="8.3" fill="#1b6b50" />
        <path d="M21.6 8.5c3.3.2 7.4 1.5 9.2 3.9.5.7.1 1.5-.7 1.7-3 .8-6.5 1-9.2.1-.9-1.9-.6-4.3.7-5.7Z" fill="#e8a317" />
        <circle cx="17" cy="9.3" r="1.45" fill="#0a0e0d" />
        <circle cx="17.5" cy="8.8" r=".45" fill="#fff" />
    </svg>
);

/** A swimming mallard facing right; the waterline is the bottom of the drawing. */
export const SwimmingDuck: React.FC<React.SVGProps<SVGSVGElement>> = props => (
    <svg viewBox="0 0 44 30" aria-hidden="true" {...props}>
        <path d="M3 17.5c1.8-3.2 3-4 4.8-3.7 2.2.4 3.7 1.6 7 1.6 4 0 6.7-2.6 11.2-2.6 6 0 9 3.6 9 8.2 0 5-4.6 9-11.5 9H15C8.5 30 4.3 26.6 3.5 21.5 3.3 20 2.4 18.6 3 17.5Z" fill="#b9b2a6" />
        <path d="M25 13c6.3-.8 10.3 3 10 8.2-.3 5-4.8 8.8-11.5 8.8 3.7-3.5 4.7-11 1.5-17Z" fill="#7d5340" />
        <path d="M10 18.5c4 2.6 9.5 2.7 14.5.8-1.5 4.3-5 6.2-8.5 5.9-3.2-.2-5.3-2.7-6-6.7Z" fill="#8f897e" />
        <path d="M15.5 24.7c2.5-.3 5-1.6 6.7-3.5l1.3.9c-1.5 2.1-3.9 3.5-6.5 3.8Z" fill="#3b4ca8" />
        <path d="M27.3 15.8 27.6 9h6.8l.4 7c-2.3 1.3-5.3 1.2-7.5-.2Z" fill="#1b6b50" />
        <path d="M27.2 14.2c2.3 1.2 5.3 1.3 7.6.1l.2 2c-2.5 1.3-5.6 1.2-7.9-.1Z" fill="#f5f7f6" />
        <circle cx="31" cy="6.8" r="5.5" fill="#1b6b50" />
        <path d="M35.9 5.4c2.2.1 5 1 6.3 2.6.4.5.1 1.1-.5 1.2-2 .5-4.4.6-6.2 0-.6-1.2-.4-2.9.4-3.8Z" fill="#e8a317" />
        <circle cx="32.7" cy="5.8" r="1" fill="#0a0e0d" />
    </svg>
);
