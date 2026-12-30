// Sduck's own 0–100 portfolio risk score: the mean of linear sub-scores,
// each clamped to 0..100. Deliberately simple and shown part by part, so
// the number can be checked by hand. Not Simply Wall St's score.

export type RiskPartKey = 'vol' | 'drawdown' | 'concentration' | 'beta';

export interface RiskPart {
    key: RiskPartKey;
    label: string;
    value: number;
    score: number;
    /** value mapped to 0 and to 100 */
    range: [number, number];
}

const RANGES: Record<RiskPartKey, { label: string; range: [number, number] }> = {
    vol: { label: '年化波動', range: [0, 0.4] },
    drawdown: { label: '最大回撤', range: [0, 0.5] },
    concentration: { label: '前三大集中度', range: [1 / 3, 1] },
    beta: { label: 'Beta', range: [0, 2] },
};

const clamp = (x: number) => Math.max(0, Math.min(100, x));

export function riskScore(inputs: Partial<Record<RiskPartKey, number | null>>): { score: number; parts: RiskPart[] } | null {
    const parts: RiskPart[] = [];
    for (const key of Object.keys(RANGES) as RiskPartKey[]) {
        const value = inputs[key];
        if (value === null || value === undefined || !Number.isFinite(value)) continue;
        const { label, range: [lo, hi] } = RANGES[key];
        parts.push({ key, label, value, score: clamp(((value - lo) / (hi - lo)) * 100), range: RANGES[key].range });
    }
    if (parts.length === 0) return null;
    return { score: parts.reduce((s, p) => s + p.score, 0) / parts.length, parts };
}

/** Share of the three largest weights (weights need not sum to 1). */
export function topConcentration(weights: number[], n = 3): number {
    const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
    if (total <= 0) return 0;
    return [...weights].sort((a, b) => b - a).slice(0, n).reduce((s, w) => s + Math.max(0, w), 0) / total;
}

export const riskLevel = (score: number) => (score < 33 ? '低' : score < 66 ? '中' : '高');
