// ------------------------------------------------------------
// Chart colors. The values live in index.css as custom properties, so one
// constant follows light and dark by itself in SVG attributes and styles.
// Canvas charts need real colors: read them with `resolveColor` (canvasColor.ts).
//
// Categorical slots are used in order and never cycled; what doesn't fit
// goes into 其他 (OTHER). The order keeps neighbours apart for color-blind
// readers.
// ------------------------------------------------------------

export const SERIES = [
    'var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)',
    'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)',
] as const;

/** Neutral: 其他, benchmarks, anything that is context rather than data */
export const OTHER = 'var(--viz-muted)';
export const RED = 'var(--viz-red)';
export const GREEN = 'var(--viz-green)';
/** The mode's own color, for a chart's single main series */
export const INVEST = 'var(--viz-invest)';
export const LEDGER = 'var(--viz-ledger)';

/** A lighter relative of a color, for a second member of the same family. */
export const tint = (color: string, share = 55) => `color-mix(in oklab, ${color} ${share}%, var(--viz-surface))`;
/** The same color see-through, for areas under a line. */
export const wash = (color: string, share = 14) => `color-mix(in oklab, ${color} ${share}%, transparent)`;
