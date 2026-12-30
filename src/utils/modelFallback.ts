// Gemini model degradation: when a model is out of quota, overloaded or
// retired, the same request goes to the next model, and the failed one is
// skipped for a while so later calls don't pay for the failure again.
// Pure: services/ai.ts keeps the cooldown map and does the fetching.

import { AGY_MODELS, type AgyModel, type GeminiModelChoice } from '../types/data';

/**
 * Next models to try after each one, at most three: the nearest Flash
 * first, then a Lite (fast, rarely short of capacity). Checked against this
 * project's key in 2026-11: 3.5 / 3.6 Flash and both Lites answered, 3.7 /
 * 3.8 Flash were often "high demand" (503), Pro had no free quota (429) and
 * every 2.5 model is closed to new users (404) — so 2.5 isn't listed.
 */
export const GEMINI_FALLBACKS: Record<GeminiModelChoice, readonly GeminiModelChoice[]> = {
    'gemini-4-hydrogen': ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash'],
    'gemini-3.8-flash': ['gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'],
    'gemini-3.7-flash': ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'],
    'gemini-3.6-flash': ['gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'],
    'gemini-3.5-flash': ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    'gemini-3.5-flash-lite': ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.6-flash'],
    'gemini-3.1-flash-lite': ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.6-flash'],
    'gemini-3.1-pro-preview': ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'],
};

export const GEMINI_LABELS: Record<GeminiModelChoice, string> = {
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gemini-3.8-flash': 'Gemini 3.8 Flash',
    'gemini-3.7-flash': 'Gemini 3.7 Flash',
    'gemini-3.6-flash': 'Gemini 3.6 Flash',
    'gemini-3.5-flash': 'Gemini 3.5 Flash',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
    'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
    'gemini-3.1-pro-preview': 'Gemini 3.1 Pro Preview',
};

/** For the advisor's picker. */
export const GEMINI_HINTS: Partial<Record<GeminiModelChoice, string>> = {
    'gemini-4-hydrogen': '最新一代，常滿載',
    'gemini-3.8-flash': '常滿載',
    'gemini-3.5-flash': '預設',
    'gemini-3.5-flash-lite': '較快',
    'gemini-3.1-flash-lite': '較快',
    'gemini-3.1-pro-preview': '需付費額度',
};

export const geminiLabel = (model: string) => GEMINI_LABELS[model as GeminiModelChoice] ?? model;

/**
 * - quota: 429 / RESOURCE_EXHAUSTED (free-tier limits are per model)
 * - overloaded: 5xx, UNAVAILABLE, or an empty answer (blocked / cut off)
 * - retired: 404, model not found or not supported for this call
 * - fatal: everything the next model would fail the same way (bad request, bad key, timeout, network)
 */
export type FailureKind = 'quota' | 'overloaded' | 'retired' | 'fatal';

export function classifyFailure(status: number, message = ''): FailureKind {
    if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(message)) return 'quota';
    if (status === 404 || /not found|is not supported|deprecated|no longer available/i.test(message)) return 'retired';
    if (status >= 500 || /overloaded|UNAVAILABLE|empty response/i.test(message)) return 'overloaded';
    return 'fatal';
}

/** How long a failed model is skipped. "High demand" spells last minutes, and each one costs a ~50 s wait. */
export const COOLDOWN_MS: Record<Exclude<FailureKind, 'fatal'>, number> = {
    quota: 5 * 60_000,
    overloaded: 3 * 60_000,
    retired: 24 * 3600_000,
};

/**
 * Models to try, in order: the preferred one, then its fallbacks, minus the
 * ones still cooling down. If every model is cooling down, all are tried
 * anyway — one may have recovered early, and an error is no better.
 */
export function modelChain(preferred: string, cooldownUntil: ReadonlyMap<string, number>, now: number, keySuffix = ''): string[] {
    const all = [preferred, ...(GEMINI_FALLBACKS[preferred as GeminiModelChoice] ?? []).filter(m => m !== preferred)];
    const ready = all.filter(m => (cooldownUntil.get(m + keySuffix) ?? 0) <= now);
    return ready.length > 0 ? ready : all;
}

/** Labels for the agy path's models. */
export const AGY_LABELS: Record<AgyModel, string> = {
    'gemini-4-neon-high': 'Gemini Neon（高）',
    'gemini-4-neon-medium': 'Gemini Neon（中）',
    'gemini-helium-high': 'Gemini Helium（高）',
    'gemini-helium-medium': 'Gemini Helium（中）',
};

export const agyLabel = (model: string) => AGY_LABELS[model as AgyModel] ?? model;

/** What a Gemini call is for. */
export type GeminiTask = 'review' | 'chat' | 'geography' | 'stock' | 'parse' | 'news';

/**
 * agy model per task. Neon reasons better but takes about twice as long as
 * Helium, so it gets the work that weighs many things at once; Helium
 * extracts and summarizes. High where a mistake costs something (a review's
 * rules, a wrong number in the records), medium where someone is waiting or
 * the job is light.
 */
export const AGY_TASK_MODELS: Record<GeminiTask, AgyModel> = {
    review: 'gemini-4-neon-high',      // weekly / monthly review over five tools' results
    chat: 'gemini-4-neon-medium',      // the advisor: open questions, but a person is waiting
    geography: 'gemini-4-neon-medium', // web search + weighing annual reports
    stock: 'gemini-helium-high',       // headlines + indicators into a short report
    parse: 'gemini-helium-high',       // statements → rows: simple, but the numbers must be right
    news: 'gemini-helium-medium',      // headlines → bullets
};

/** The other family backs a model up, so one family being busy doesn't stop both. */
export const AGY_BACKUPS: Record<AgyModel, AgyModel> = {
    'gemini-4-neon-high': 'gemini-helium-high',
    'gemini-4-neon-medium': 'gemini-helium-high',
    'gemini-helium-high': 'gemini-4-neon-medium',
    'gemini-helium-medium': 'gemini-4-neon-medium',
};

/** `choice` is the stored setting: 'auto', unknown or a model agy has dropped = by task. */
export const agyModelFor = (task: GeminiTask, choice?: string): AgyModel =>
    AGY_MODELS.find(m => m === choice) ?? AGY_TASK_MODELS[task];
