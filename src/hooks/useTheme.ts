import { createContext, useContext, type CSSProperties } from 'react';
import { GREEN, RED } from '../utils/palette';

export interface ThemeState {
    darkMode: boolean;
    /** 'TW' = red up / green down, 'US' = green up / red down */
    colorMode: 'TW' | 'US';
}

export const ThemeContext = createContext<ThemeState>({ darkMode: false, colorMode: 'TW' });

export const useTheme = () => useContext(ThemeContext);

/** Colors for gains / losses that follow the red-up / green-up setting (CSS variables: see utils/palette.ts). */
export const gainLossColors = (colorMode: 'TW' | 'US') =>
    colorMode === 'TW' ? { up: RED, down: GREEN } : { up: GREEN, down: RED };

const TICK = { fill: 'var(--viz-axis)' } as const;
const TOOLTIP: CSSProperties = {
    borderRadius: '10px',
    border: '1px solid var(--viz-grid)',
    boxShadow: 'var(--shadow-pop)',
    backgroundColor: 'var(--viz-surface)',
    color: 'inherit',
    fontSize: '12px',
    padding: '8px 10px',
    fontVariantNumeric: 'tabular-nums',
};

/** Recharts styling. Grid lines are solid and faint, axes have no line, marks carry the color. */
export function useChartTheme() {
    const { colorMode } = useTheme();
    return {
        ...gainLossColors(colorMode),
        axisTick: { fontSize: 11, ...TICK },
        smallAxisTick: { fontSize: 10, ...TICK },
        gridStroke: 'var(--viz-grid)',
        tooltipStyle: TOOLTIP,
        tooltipLabelStyle: { color: 'var(--viz-axis)', marginBottom: 2 } as CSSProperties,
        muted: 'var(--viz-muted)',
    };
}
