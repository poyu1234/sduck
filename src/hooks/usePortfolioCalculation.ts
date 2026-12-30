import { useMemo } from 'react';
import type { Transaction, PortfolioSummary } from '../types';
import { computePortfolio } from '../utils/portfolio';

export function usePortfolioCalculation(
    transactions: Transaction[],
    currentPrices: Record<string, number>, // ticker -> price
    exchangeRateUSD: number, // USD -> TWD
    exchangeRateJPY: number, // JPY -> TWD
    manualCashTWD: number = 0, // Manually maintained cash per currency
    manualCashUSD: number = 0,
    manualCashJPY: number = 0
): PortfolioSummary {
    return useMemo(() => computePortfolio({
        transactions,
        prices: currentPrices,
        fx: { USD: exchangeRateUSD, JPY: exchangeRateJPY },
        cash: { TWD: manualCashTWD, USD: manualCashUSD, JPY: manualCashJPY },
    }), [transactions, currentPrices, exchangeRateUSD, exchangeRateJPY, manualCashTWD, manualCashUSD, manualCashJPY]);
}
