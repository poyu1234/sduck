export const formatCurrency = (value: number, currency: 'TWD' | 'USD' | 'JPY', minimumFractionDigits = 0) => {
    const isJPY = currency === 'JPY';
    const isUSD = currency === 'USD';

    let minDigits = minimumFractionDigits;
    let maxDigits = minimumFractionDigits;

    if (isUSD) {
        minDigits = 2;
        maxDigits = 2;
    } else if (isJPY) {
        minDigits = 0;
        maxDigits = 0; // JPY usually no decimals
    } else {
        // TWD
        maxDigits = Math.max(0, minimumFractionDigits);
    }

    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: minDigits,
        maximumFractionDigits: maxDigits,
    }).format(value);
};

export const formatNumber = (value: number, minimumFractionDigits = 0, maximumFractionDigits = 2) => {
    return new Intl.NumberFormat('en-US', {
        minimumFractionDigits,
        maximumFractionDigits,
    }).format(value);
};

export const formatPercent = (value: number) => {
    return new Intl.NumberFormat('en-US', {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(value / 100);
};

export const marketLabel = (market: 'TW' | 'US' | 'JP') =>
    market === 'US' ? '美股' : market === 'JP' ? '日股' : '台股';

const RED = 'text-red-600 dark:text-red-400';
const GREEN = 'text-green-700 dark:text-green-400';

export const getColorClass = (value: number, market: 'TW' | 'US') => {
    if (value === 0) return 'text-gray-500 dark:text-gray-400';

    return (value > 0) === (market === 'TW') ? RED : GREEN;
};

export const getBgColorClass = (value: number, market: 'TW' | 'US') => {
    if (value === 0) return 'bg-gray-100 dark:bg-gray-800';

    if (market === 'TW') {
        return value > 0 ? 'bg-red-50 dark:bg-red-900/20' : 'bg-green-50 dark:bg-green-900/20';
    } else {
        return value > 0 ? 'bg-green-50 dark:bg-green-900/20' : 'bg-red-50 dark:bg-red-900/20';
    }
};

/** Today (or `d`) as YYYY-MM-DD in local time — `toISOString()` is UTC and
 *  rolls back a day before 08:00 in Taiwan. */
export const localISODate = (d: Date = new Date()): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Native-currency → TWD multiplier for a market. */
export const fxOf = (market: 'TW' | 'US' | 'JP', fxUSD: number, fxJPY: number): number =>
    market === 'US' ? fxUSD : market === 'JP' ? fxJPY : 1;

export const currencyOf = (market: 'TW' | 'US' | 'JP'): 'TWD' | 'USD' | 'JPY' =>
    market === 'US' ? 'USD' : market === 'JP' ? 'JPY' : 'TWD';
