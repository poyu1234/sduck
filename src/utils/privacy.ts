import { formatCurrency } from './format';

// ------------------------------------------------------------
// "Hide amounts" mode: money totals and share counts are replaced by a
// mask, while percentages, per-share prices, FX rates and dates stay
// readable — enough to discuss performance without revealing size.
// ------------------------------------------------------------

export const MASK = '••••';

type Currency = 'TWD' | 'USD' | 'JPY';

/** "NT$••••", "$••••", "¥••••" — the currency symbol stays, the number doesn't. */
export const maskedCurrency = (currency: Currency): string => formatCurrency(0, currency).replace(/[\d.,]+/, MASK);

export interface AmountFormatter {
    hidden: boolean;
    /** Money amount (net worth, market value, P&L, cash, totals). */
    money: (value: number, currency: Currency, minimumFractionDigits?: number) => string;
    /** Same, with a leading "+" for gains; the mask carries no sign. */
    signedMoney: (value: number, currency: Currency, minimumFractionDigits?: number) => string;
    /** Share count or other quantity. */
    qty: (value: number, maximumFractionDigits?: number) => string;
    /** Bare number for chart axes ("120k"); masked when hidden. */
    axis: (text: string) => string;
}

export function amountFormatter(hidden: boolean): AmountFormatter {
    return {
        hidden,
        money: (value, currency, digits = 0) => (hidden ? maskedCurrency(currency) : formatCurrency(value, currency, digits)),
        signedMoney: (value, currency, digits = 0) =>
            (hidden ? maskedCurrency(currency) : `${value > 0 ? '+' : ''}${formatCurrency(value, currency, digits)}`),
        qty: (value, digits = 4) => (hidden ? MASK : value.toLocaleString(undefined, { maximumFractionDigits: digits })),
        axis: text => (hidden ? '' : text),
    };
}
