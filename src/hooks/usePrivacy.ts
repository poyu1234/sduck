import { createContext, useContext, useMemo } from 'react';
import { amountFormatter, type AmountFormatter } from '../utils/privacy';

/** Whether amounts are hidden; provided by App (per-browser preference). */
export const PrivacyContext = createContext(false);

/** Formatters that mask money and share counts while "hide amounts" is on. */
export function usePrivacy(): AmountFormatter {
    const hidden = useContext(PrivacyContext);
    return useMemo(() => amountFormatter(hidden), [hidden]);
}
