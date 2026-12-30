import React from 'react';
import type { Market } from '../../types';
import { marketLabel } from '../../utils/format';

/** Which market a ticker trades in, small enough to sit before it. */
export const MarketTag: React.FC<{ market: Market }> = ({ market }) => (
    <span title={marketLabel(market)} className="inline-block rounded bg-gray-100 dark:bg-gray-700 px-1 py-px text-[10px] font-semibold leading-tight tracking-wide text-gray-500 dark:text-gray-300 align-middle">
        {market}
    </span>
);
