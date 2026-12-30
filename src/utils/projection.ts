import type { ProjectionSettings } from '../types/strategy';

// ------------------------------------------------------------
// Where saving and investing every month could lead: many random futures
// with the same average return and volatility, month by month, and how
// often they reach a goal. Everything in today's money (inflation taken off
// the return; contributions keep their purchasing power).
// ------------------------------------------------------------

export interface ProjectionResult {
    /** one entry a quarter, starting with today */
    years: number[];
    p10: number[];
    p25: number[];
    p50: number[];
    p75: number[];
    p90: number[];
    /** what was put in, without any return */
    paidIn: number[];
    /** share of futures at or above the goal at the end; null without a goal */
    goalChance: number | null;
    /** first year by which half of the futures have reached the goal; null = not within the horizon */
    goalYear: number | null;
    /** share of futures that end below what was paid in */
    lossChance: number;
}

/** Small seeded generator: the same inputs always draw the same futures. */
export function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const quantile = (sorted: Float64Array, q: number) => {
    const at = (sorted.length - 1) * q;
    const lo = Math.floor(at);
    return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
};

const STEP_MONTHS = 3;

export function project(startTWD: number, s: ProjectionSettings, paths = 2000, seed = 20260101): ProjectionResult {
    const random = mulberry32(seed);
    const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    // `annualReturn` is the average growth a fund would report (geometric), so
    // the middle future grows at it whatever the volatility is
    const drift = Math.log((1 + s.annualReturn) / (1 + s.inflation)) / 12;
    const sd = s.volatility / Math.sqrt(12);
    const months = Math.round(s.years * 12);
    const steps = Math.floor(months / STEP_MONTHS);
    const at = Array.from({ length: steps + 1 }, () => new Float64Array(paths));
    const reached = new Int32Array(steps + 1);
    for (let p = 0; p < paths; p++) {
        let v = startTWD;
        let hit = s.goalTWD > 0 && v >= s.goalTWD;
        if (hit) reached[0]++;
        at[0][p] = v;
        for (let m = 1; m <= steps * STEP_MONTHS; m++) {
            v = Math.max(0, v * Math.exp(drift + sd * normal()) + s.monthlyTWD);
            if (m % STEP_MONTHS !== 0) continue;
            const k = m / STEP_MONTHS;
            at[k][p] = v;
            if (!hit && s.goalTWD > 0 && v >= s.goalTWD) { hit = true; reached[k]++; }
        }
    }
    const last = at[steps];
    const paidIn = at.map((_, k) => startTWD + s.monthlyTWD * k * STEP_MONTHS);
    const end = paidIn[steps];
    const goalChance = s.goalTWD > 0 ? last.filter(v => v >= s.goalTWD).length / paths : null;
    const lossChance = last.filter(v => v < end).length / paths;
    let goalYear: number | null = null;
    if (s.goalTWD > 0) {
        let sum = 0;
        for (let k = 0; k <= steps && goalYear === null; k++) { sum += reached[k]; if (sum >= paths / 2) goalYear = (k * STEP_MONTHS) / 12; }
    }
    at.forEach(a => a.sort());
    const line = (q: number) => at.map(a => quantile(a, q));
    return {
        years: at.map((_, k) => (k * STEP_MONTHS) / 12), paidIn, goalChance, goalYear, lossChance,
        p10: line(0.1), p25: line(0.25), p50: line(0.5), p75: line(0.75), p90: line(0.9),
    };
}
