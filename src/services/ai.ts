// ============================================================
// AI service — Gemini. Default: the local Antigravity CLI through
// /api/agy (server/agyGemini.ts, the user's Google login, no key);
// fallback and alternative: the REST API through /api/gemini/* with the
// key from .env.local, attached server-side (setting gemini_transport).
// ============================================================

import type { PortfolioSummary, Transaction, Market, TransactionType, ChatMessage, StockReport } from '../types';
import type { TechnicalSnapshot } from '../utils/technical';
import type { NewsItem } from './api';
import { isPlausibleFxRate } from '../utils/fx';
import { localISODate } from '../utils/format';
import type { PerformanceReview } from '../utils/performanceReview';
import type { BankRow, HoldingRow } from '../utils/statementTable';
import { maskIdentifiers, parseDate } from '../utils/statementTable';
import { stripFrontmatter } from '../utils/markdown';
import reviewSkill from '../../.claude/skills/sduck-review/SKILL.md?raw';
import { computeSectorRows, CATEGORY_LABELS } from '../utils/sectors';
import { getLatestRiskMetrics } from '../hooks/useRiskMetrics';
import { getLatestStockAnalysis } from '../hooks/useStockAnalysis';
import { getStoreData, readCollection, updateCollection } from './dataStore';
import { SETTING_DEFAULTS, type AgyModel, type GeminiTransport } from '../types/data';
import { parseRevenueGeoResponse, type RevenueGeoEntry } from '../utils/revenueGeo';
import type { NewsArticle, NewsScope, NewsSummary } from '../utils/news';
import { AGY_BACKUPS, agyLabel, agyModelFor, classifyFailure, COOLDOWN_MS, geminiLabel, modelChain, type FailureKind, type GeminiTask } from '../utils/modelFallback';
import { notify } from '../utils/notify';

// The API-key path (agy picks by task, AGY_TASK_MODELS in utils/modelFallback.ts).
// Report writing wants quality; statement parsing is structured extraction
// where the lite model is faster and cheaper.
const REPORT_MODEL = 'gemini-3.5-flash';
const PARSER_MODEL = 'gemini-3.1-flash-lite';

export class AIError extends Error {
    readonly isMissingKey: boolean;
    constructor(message: string, isMissingKey = false) {
        super(message);
        this.isMissingKey = isMissingKey;
    }
}

/** A failed call, classified so the next model can be tried (utils/modelFallback.ts). */
class GeminiFailure extends AIError {
    readonly kind: FailureKind;
    constructor(message: string, kind: FailureKind) {
        super(message);
        this.kind = kind;
    }
}

const FAILURE_LABEL: Record<Exclude<FailureKind, 'fatal'>, string> = { quota: '額度用完', overloaded: '暫時忙碌', retired: '已停用' };

/** model (+ "+search" for grounded calls, which have their own quota) → skip until */
const cooldownUntil = new Map<string, number>();
const announcedFallbacks = new Set<string>();

/** What a Gemini call asks for, independent of how it is sent (agy CLI or API key). */
interface GenRequest {
    system?: string;
    turns: { role: 'user' | 'model'; text: string }[];
    temperature?: number;
    /** Answer is JSON (API: JSON mode) */
    json?: boolean;
    /** Answer follows this JSON schema (API: responseSchema; agy: --json-schema) */
    schema?: object;
    /** May search the web (API: google_search grounding; agy: the search_web tool) */
    search?: boolean;
    /** A picture that goes with the last turn. Only the API takes one: agy has no way to read files here */
    image?: StatementImage;
}

export interface StatementImage { mimeType: string; base64: string }

function toApiBody(req: GenRequest): object {
    // google_search grounding is rejected when combined with JSON response mode.
    return {
        ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
        contents: req.turns.map((t, i) => ({
            role: t.role,
            parts: [...(req.image && i === req.turns.length - 1 ? [{ inlineData: { mimeType: req.image.mimeType, data: req.image.base64 } }] : []), { text: t.text }],
        })),
        ...(req.search ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: {
            temperature: req.temperature ?? 0.3,
            ...(req.json || req.schema ? { responseMimeType: 'application/json' } : {}),
            ...(req.schema ? { responseSchema: req.schema } : {}),
        },
    };
}

/** agy takes one prompt: the instructions, then earlier turns as a transcript, then the request. */
export function toAgyPrompt(req: GenRequest): string {
    const parts: string[] = [];
    if (req.system) parts.push(`## 指示\n${req.system}`);
    const history = req.turns.slice(0, -1);
    if (history.length > 0) {
        parts.push(`## 先前的對話（由舊到新）\n${history.map(t => `[${t.role === 'user' ? '使用者' : '助理'}]\n${t.text}`).join('\n\n')}`);
    }
    const last = req.turns[req.turns.length - 1]?.text ?? '';
    parts.push(history.length > 0 || req.system ? `## 這次的請求\n${last}` : last);
    if (req.json && !req.schema) parts.push('只回傳 JSON，不要其他文字或程式碼區塊。');
    return parts.join('\n\n');
}

async function callGeminiOnce(model: string, body: object): Promise<string> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 95000);
    try {
        const response = await fetch(`/api/gemini/v1beta/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(body),
        });
        const json = await response.json().catch(() => null);
        // The middleware answers 503 { error: "GEMINI_API_KEY not configured…" }; Gemini's own 503 is an overload
        if (response.status === 503 && typeof json?.error === 'string' && json.error.includes('GEMINI_API_KEY')) {
            throw new AIError('尚未設定 GEMINI_API_KEY，請在 .env.local 加入後重啟 dev server。', true);
        }
        if (!response.ok) {
            const message = json?.error?.message || `Gemini HTTP ${response.status}`;
            throw new GeminiFailure(message, classifyFailure(response.status, message));
        }
        const text = (json?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p?.text ?? '').join('');
        if (!text) throw new GeminiFailure('Gemini empty response', 'overloaded');
        return text;
    } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') throw new AIError('Gemini 請求逾時');
        throw e;
    } finally {
        clearTimeout(timeoutId);
    }
}

/** agy could not be used at all (not installed, not logged in, the dev server unreachable). */
class AgyUnavailable extends AIError {}

/** Gemini API schema (OpenAPI subset: "ARRAY", nullable) → standard JSON Schema, which agy takes. */
export function toJsonSchema(schema: unknown): unknown {
    if (Array.isArray(schema)) return schema.map(toJsonSchema);
    if (!schema || typeof schema !== 'object') return schema;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
        if (key === 'nullable') continue;
        if (key === 'type' && typeof value === 'string') out.type = value.toLowerCase();
        else if (key === 'properties' && value && typeof value === 'object') {
            out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSchema(v)]));
        } else out[key] = key === 'items' ? toJsonSchema(value) : value;
    }
    if ((schema as { nullable?: boolean }).nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
    return out;
}

/** One call through the local agy CLI (server/agyGemini.ts). */
async function callAgyOnce(model: AgyModel, req: GenRequest): Promise<string> {
    // --json-schema answers through a tool call, whose arguments are an object: wrap a top-level array
    const converted = req.schema ? toJsonSchema(req.schema) as { type?: unknown } : undefined;
    const wrapArray = converted?.type === 'array';
    const schema = converted ? (wrapArray ? { type: 'object', properties: { items: converted }, required: ['items'] } : converted) : undefined;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 180000);
    try {
        const response = await fetch('/api/agy/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ model, prompt: toAgyPrompt(req), ...(schema ? { schema } : {}), ...(req.search ? { search: true } : {}) }),
        });
        const json = await response.json().catch(() => null) as { text?: string; structured?: unknown; error?: string; kind?: string } | null;
        if (!response.ok || !json) {
            const message = json?.error ?? `agy HTTP ${response.status}`;
            if (json?.kind === 'unavailable' || response.status === 404 || !json) throw new AgyUnavailable(message);
            throw new GeminiFailure(message, (json.kind as FailureKind) ?? 'overloaded');
        }
        if (wrapArray && json.structured && typeof json.structured === 'object') {
            return JSON.stringify((json.structured as { items?: unknown }).items ?? []);
        }
        if (!json.text) throw new GeminiFailure('agy empty response', 'overloaded');
        return json.text;
    } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') throw new AIError('agy 請求逾時');
        if (e instanceof TypeError) throw new AgyUnavailable(e.message); // network: dev server not reachable
        throw e;
    } finally {
        clearTimeout(timeoutId);
    }
}

/** Gemini transport and agy model, from the settings (read at call time). */
function geminiRoute(task: GeminiTask): { transport: GeminiTransport; agyModel: AgyModel } {
    const settings = getStoreData().settings;
    const transport = settings.gemini_transport ?? SETTING_DEFAULTS.gemini_transport;
    return { transport, agyModel: agyModelFor(task, settings.agy_model) };
}

/**
 * agy first (when chosen): the model, then one backup, each skipped for a
 * while after a quota / overload failure. If agy can't answer, the request
 * moves to the API-key path once (with a toast); errors every model would
 * repeat are thrown at once.
 */
async function requestViaAgy(model: AgyModel, req: GenRequest): Promise<{ text: string } | { failure: AIError }> {
    const chain = [model, AGY_BACKUPS[model]];
    const ready = chain.filter(m => (cooldownUntil.get(`agy:${m}`) ?? 0) <= Date.now());
    let last: AIError | null = null;
    for (const m of ready.length > 0 ? ready : chain) {
        try {
            const text = await callAgyOnce(m, req);
            if (m !== model && !announcedFallbacks.has(`agy:${model}>${m}`)) {
                announcedFallbacks.add(`agy:${model}>${m}`);
                notify(`${agyLabel(model)} 暫時無法使用，改用 ${agyLabel(m)}`, { kind: 'info' });
            }
            return { text };
        } catch (e) {
            if (e instanceof AgyUnavailable) return { failure: e };
            if (!(e instanceof GeminiFailure) || e.kind === 'fatal') throw e;
            cooldownUntil.set(`agy:${m}`, Date.now() + COOLDOWN_MS[e.kind]);
            last = e;
        }
    }
    return { failure: last ?? new AIError('agy 沒有回應') };
}

async function requestGemini(preferred: string, req: GenRequest, task: GeminiTask): Promise<string> {
    const route = geminiRoute(task);
    let agyFailure: AIError | null = null;
    if (route.transport === 'agy' && !req.image) {
        const viaAgy = await requestViaAgy(route.agyModel, req);
        if ('text' in viaAgy) return viaAgy.text;
        agyFailure = viaAgy.failure;
    }
    try {
        const text = await requestViaApi(preferred, toApiBody(req), !!req.search);
        if (agyFailure && !announcedFallbacks.has('agy>api')) {
            announcedFallbacks.add('agy>api');
            notify(`agy 無法使用（${agyFailure.message}），這次改用 Gemini API`, { kind: 'info' });
        }
        return text;
    } catch (e) {
        // No API key either: the agy problem is the one worth showing
        if (agyFailure && e instanceof AIError && e.isMissingKey) throw new AIError(agyFailure.message);
        throw e;
    }
}

/**
 * The API-key path, with model degradation: the preferred model first, then
 * its fallbacks; a model that ran out of quota, was overloaded or retired is
 * skipped for a while. Errors the next model would repeat (bad request,
 * missing key, timeout) are thrown at once.
 */
async function requestViaApi(preferred: string, body: object, grounded = false): Promise<string> {
    const suffix = grounded ? '+search' : '';
    let last: GeminiFailure | null = null;
    for (const model of modelChain(preferred, cooldownUntil, Date.now(), suffix)) {
        try {
            const text = await callGeminiOnce(model, body);
            if (model !== preferred && !announcedFallbacks.has(`${preferred}>${model}${suffix}`)) {
                announcedFallbacks.add(`${preferred}>${model}${suffix}`);
                const why = last && last.kind !== 'fatal' ? FAILURE_LABEL[last.kind] : '暫時無法使用';
                notify(`${geminiLabel(preferred)} ${why}，改用 ${geminiLabel(model)}`, { kind: 'info' });
            }
            return text;
        } catch (e) {
            if (!(e instanceof GeminiFailure) || e.kind === 'fatal') throw e;
            cooldownUntil.set(model + suffix, Date.now() + COOLDOWN_MS[e.kind]);
            last = e;
        }
    }
    if (last?.kind === 'quota') throw new AIError('Gemini 的額度暫時用完了（備用模型也是），請稍後再試。');
    if (last?.kind === 'overloaded') throw new AIError('Gemini 暫時忙碌（備用模型也是），請稍後再試。');
    throw last ?? new AIError('Gemini 沒有回應');
}

async function generateWithGemini(model: string, task: GeminiTask, prompt: string, options?: { json?: boolean; schema?: object; search?: boolean; image?: StatementImage }): Promise<string> {
    return requestGemini(model, {
        turns: [{ role: 'user', text: prompt }],
        temperature: 0.3,
        ...(options?.json ? { json: true } : {}),
        ...(options?.schema ? { schema: options.schema } : {}),
        ...(options?.search ? { search: true } : {}),
        ...(options?.image ? { image: options.image } : {}),
    }, task);
}

// ------------------------------------------------------------
// Portfolio performance report (weekly / monthly)
// ------------------------------------------------------------

// "（TWD 100,000／USD 5,000）"—only currencies actually held, empty when TWD-only
function cashBreakdown(summary: PortfolioSummary): string {
    const parts = (['TWD', 'USD', 'JPY'] as const)
        .filter(c => summary.cashByCurrency[c] > 0)
        .map(c => `${c} ${Math.round(summary.cashByCurrency[c]).toLocaleString()}`);
    return parts.length > 1 ? `（${parts.join('／')}）` : '';
}

const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const nt = (v: number) => `NT$${Math.round(v).toLocaleString()}`;

/** One compact line per holding, largest first: weight, cost, price, P&L
 *  in TWD with its FX part for foreign holdings. */
function holdingLines(summary: PortfolioSummary): string {
    // Bond rows are in face value and price per 1 of face; spell them out as bonds
    const bonds = new Map(readCollection('bonds').map(b => [b.ticker, b]));
    return [...summary.holdings]
        .sort((a, b) => b.weight - a.weight)
        .map(h => {
            const fxPart = h.market === 'TW' ? '' : `，其中匯率 ${nt(h.fxPLTWD)}`;
            const sign = h.unrealizedPLPercent >= 0 ? '+' : '';
            const bond = bonds.get(h.ticker);
            const position = bond
                ? `債券（票面 ${pct(bond.couponRate, 3)}、${bond.maturity} 到期）面額${h.quantity}@${pct(h.averageCost, 2)} 現${pct(h.currentPrice, 2)}`
                : `${h.quantity}股@${h.averageCost.toFixed(2)} 現${h.currentPrice.toFixed(2)}`;
            return `${h.ticker} ${h.market} 權重${pct(h.weight)} ${position} ${sign}${h.unrealizedPLPercent.toFixed(1)}%（台幣損益 ${nt(h.unrealizedPLTWD)}${fxPart}）`;
        })
        .join('\n');
}

/**
 * The structure the prompts ask about (concentration, FX exposure) as
 * numbers, plus risk metrics and sector mix when a recent computation is
 * cached. Reads caches only — never triggers a fetch.
 */
function structureLines(summary: PortfolioSummary): string {
    const exposure = summary.currencyExposure;
    const total = exposure.TWD + exposure.USD + exposure.JPY;
    const lines: string[] = [];
    if (total > 0) {
        const parts = (['TWD', 'USD', 'JPY'] as const)
            .filter(c => exposure[c] > 0)
            .map(c => `${c} ${pct(exposure[c] / total, 0)}`);
        lines.push(`幣別曝險（含現金）：${parts.join('／')}`);
    }
    if (summary.holdings.length > 0) {
        const c = summary.concentration;
        lines.push(`集中度：最大持股 ${pct(c.top1, 0)}｜前五大 ${pct(c.top5, 0)}｜有效分散檔數 ${c.effectiveN.toFixed(1)}`);
    }
    if (Math.abs(summary.unrealizedFxPLTWD) >= 1) {
        lines.push(`未實現損益中的匯率影響：${nt(summary.unrealizedFxPLTWD)}`);
    }
    const { USD, JPY } = summary.foreignCash;
    if (USD.amount > 0 || JPY.amount > 0) {
        const held = [USD.amount > 0 ? `USD ${USD.amount.toFixed(2)}` : '', JPY.amount > 0 ? `JPY ${JPY.amount.toFixed(0)}` : ''].filter(Boolean).join('、');
        lines.push(`外幣交割留在外幣帳戶：${held}，未實現匯率損益 ${nt(summary.foreignCashFxPLTWD)}`);
    }

    const analysis = getLatestStockAnalysis();
    if (summary.holdings.some(h => analysis[h.ticker])) {
        const top = computeSectorRows(summary.holdings, analysis).rows
            .slice(0, 3)
            .map(r => `${CATEGORY_LABELS[r.category] ?? r.category} ${r.percent.toFixed(0)}%`);
        if (top.length > 0) lines.push(`前三大產業（ETF 已拆解）：${top.join('、')}`);
    }

    const risk = getLatestRiskMetrics();
    if (risk && risk.metrics.annReturn !== null) {
        const m = risk.metrics;
        lines.push(`目前持股回測（${risk.period}，對 ${risk.benchmark}，台幣計）：年化報酬 ${pct(m.annReturn ?? 0)}｜年化波動 ${pct(m.annVol ?? 0)}｜Sharpe ${(m.sharpeRatio ?? 0).toFixed(2)}｜Beta ${(m.beta ?? 0).toFixed(2)}｜最大回撤 ${pct(m.maxDrawdown ?? 0)}`);
    }
    return lines.join('\n');
}

export interface ReviewReportContext {
    period: 'week' | 'month';
    summary: PortfolioSummary;
    /** The deterministic numbers: what the MCP tools of the routine would return */
    review: PerformanceReview;
    due: { ticker: string; market: Market; kind: string; statement: string; invalidation: string; nextReview?: string; lastVerdict?: string; weightPercent?: number; unrealizedPLPercent?: number; health?: string }[];
    health: { ticker: string; state: string; findings: string[] }[];
    regime: { market: Market; state: string; ceilingPercent: number; stockSharePercent: number | null; asOf: string }[];
}

/**
 * The 週／月檢討 routine through Gemini, for when Claude is not available:
 * the same instructions (.claude/skills/sduck-review/SKILL.md) with the tool
 * results computed in the browser and passed in as data.
 */
export async function generateReviewReport({ period, summary, review, due, health, regime }: ReviewReportContext): Promise<string> {
    const today = localISODate();
    const data = {
        performance_review: review,
        theses_due: due,
        dividend_health: health,
        market_regime: regime,
        portfolio_summary: {
            netWorthTWD: Math.round(summary.totalNetWorthTWD),
            totalPLTWD: Math.round(summary.totalPLTWD),
            unrealizedPLTWD: Math.round(summary.totalUnrealizedPLTWD),
            realizedPLTWD: Math.round(summary.totalRealizedPLTWD),
            dividendsTWD: Math.round(summary.totalDividendsTWD),
            holdings: summary.holdings.length,
            concentration: summary.concentration,
        },
    };
    const prompt = `你是使用者的投資流程教練。這次是例行的「${period === 'week' ? '週檢討' : '月檢討'}」（period = ${period}），今天是 ${today}。
下面「工具結果」已經由 Sduck 算好，對應流程裡的五個工具，直接使用，不要自己重算或猜數字。照流程的「報告格式」寫，你沒有寫入工具。

${stripFrontmatter(reviewSkill)}

## 工具結果（JSON）
${JSON.stringify(data)}`;
    return generateWithGemini(REPORT_MODEL, 'review', prompt);
}

// ------------------------------------------------------------
// Advisor chat (multi-turn, portfolio context as systemInstruction)
// ------------------------------------------------------------

export type { ChatMessage } from '../types';

// Compact portfolio context rebuilt on every send: it tracks current prices
// without polluting the chat history, and stays lean to save tokens.
export function buildAdvisorContext(summary: PortfolioSummary, transactions: Transaction[]): string {
    const txLines = [...transactions]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 10)
        .map(t => `${t.date} ${t.type} ${t.ticker} ${t.quantity}股@${t.price}`)
        .join('\n');

    return `你是使用者的投資組合助理，用繁體中文精簡回答（預設 150 字內，除非使用者要求詳細），可使用簡單的 Markdown（粗體、清單），不要使用表情符號。
你只有以下資料，沒有即時行情或新聞；不確定的事就說不確定。回答屬參考資訊而非投資建議，僅在給出方向性看法時提醒一次即可，不必每則重複。
今天日期：${localISODate()}

## 投資組合
總淨值 ${nt(summary.totalNetWorthTWD)}｜成本 ${nt(summary.totalCostTWD)}｜未實現 ${nt(summary.totalUnrealizedPLTWD)}｜已實現 ${nt(summary.totalRealizedPLTWD)}｜股利 ${nt(summary.totalDividendsTWD)}｜現金 ${nt(summary.totalCashInTWD)}${cashBreakdown(summary)}
匯率 USD ${summary.fxRateUSD.toFixed(2)}｜JPY ${summary.fxRateJPY.toFixed(4)}
${structureLines(summary)}
持股（代號 市場 權重 股數@均價 現價 損益%）：
${holdingLines(summary) || '（無持股）'}

## 最近交易
${txLines || '（無交易）'}`;
}

// Only the last N turns are resent per call (the middleware is stateless).
const CHAT_HISTORY_LIMIT = 12;

export async function chatWithGemini(messages: ChatMessage[], systemInstruction: string, model: string = REPORT_MODEL): Promise<string> {
    return requestGemini(model, {
        system: systemInstruction,
        turns: messages.slice(-CHAT_HISTORY_LIMIT).map(m => ({ role: m.role, text: m.text })),
        temperature: 0.4,
    }, 'chat');
}

// ------------------------------------------------------------
// Per-stock short-term report (headlines from Finnhub/Google News
// via fetchStockNews + client-computed technical snapshot)
// ------------------------------------------------------------

export type { StockReport, StockReportSource } from '../types';

export interface StockReportContext {
    ticker: string;
    market: Market;
    companyHint?: string; // sector/industry
    holding: { quantity: number; averageCost: number; currentPrice: number; unrealizedPLPercent: number };
    technical: TechnicalSnapshot | null;
    news: NewsItem[];
}

// Day-keyed cache so re-expanding a holding (or reloading, or opening the
// app in another browser) the same day doesn't re-bill. Kept in the SQLite
// store's stock_reports table, pruned to 7 days / 30 entries.
const REPORT_MAX_AGE_MS = 7 * 86400 * 1000;
const REPORT_MAX_COUNT = 30;

const todayKey = () => localISODate();
const reportId = (market: Market, ticker: string) => `${market}:${ticker}|${todayKey()}`;

function findReport(id: string): StockReport | null {
    const hit = readCollection('stockReports').find(r => r.id === id);
    return hit ? { text: hit.text, sources: hit.sources, generatedAt: hit.generatedAt } : null;
}

function saveReport(id: string, report: StockReport) {
    const cutoff = Date.now() - REPORT_MAX_AGE_MS;
    updateCollection('stockReports', prev => [...prev.filter(r => r.id !== id && r.generatedAt >= cutoff), { id, ...report }]
        .sort((a, b) => a.generatedAt - b.generatedAt)
        .slice(-REPORT_MAX_COUNT));
}

export function getCachedStockReport(ticker: string, market: Market): StockReport | null {
    return findReport(reportId(market, ticker));
}

const fmt = (v: number | null | undefined, digits = 2) =>
    v === null || v === undefined ? 'N/A' : v.toFixed(digits);

function buildStockReportPrompt(ctx: StockReportContext): string {
    const { ticker, market, companyHint, holding, technical: t, news } = ctx;
    const marketName = market === 'TW' ? '台股' : market === 'JP' ? '日股' : '美股';

    const technicalBlock = t
        ? `收盤 ${fmt(t.lastClose)}｜SMA20 ${fmt(t.sma20)}｜SMA60 ${fmt(t.sma60)}｜RSI14 ${fmt(t.rsi14, 1)}
52週高/低 ${fmt(t.high52w)}/${fmt(t.low52w)}（距高點 ${fmt(t.pctFromHigh52w, 1)}%）
近1週/1月/3月報酬 ${fmt(t.ret1w, 1)}%/${fmt(t.ret1m, 1)}%/${fmt(t.ret3m, 1)}%｜20日年化波動 ${fmt(t.annVol20d, 1)}%
（截至 ${t.lastDate}，依日收盤價計算）`
        : '（暫無歷史價格資料，請在報告中略過技術面章節並註明）';

    const newsBlock = news.length > 0
        ? news.map(n => `- [${n.date}] ${n.title}${n.source ? `（${n.source}）` : ''}`).join('\n')
        : '（近 7 天無可取得的新聞，「近期新聞摘要」章節請直接註明）';

    return `你是一位股票分析師。請針對 ${marketName} ${ticker}${companyHint ? `（${companyHint}）` : ''} 撰寫一份繁體中文短期分析報告。

## 使用者持有狀況
${holding.quantity} 股，均價 ${fmt(holding.averageCost)}，現價 ${fmt(holding.currentPrice)}，未實現損益 ${fmt(holding.unrealizedPLPercent, 1)}%

## 近期新聞標題（近 7 天）
${newsBlock}

## 技術指標
${technicalBlock}

要求：
1. 以 Markdown 撰寫，分三個小節「### 近期新聞摘要」「### 技術面」「### 短期觀察」，條列務實，總長 300 字以內，不要使用表情符號。
2. 新聞摘要只根據上面的標題歸納重點並註明日期，與該股無關的標題要忽略；沒有重大新聞就直說。技術面只根據上面提供的數字解讀，不要編造其他指標。
3. 結尾加一行：「以上為 AI 生成之參考資訊，非投資建議。」`;
}

export async function generateStockReport(ctx: StockReportContext, force = false): Promise<StockReport> {
    const key = reportId(ctx.market, ctx.ticker);
    if (!force) {
        const cached = findReport(key);
        if (cached) return cached;
    }

    const text = await generateWithGemini(REPORT_MODEL, 'stock', buildStockReportPrompt(ctx));
    const report: StockReport = {
        text,
        sources: ctx.news
            .filter(n => n.link)
            .slice(0, 5)
            .map(n => ({ title: n.title, uri: n.link })),
        generatedAt: Date.now(),
    };

    saveReport(key, report);
    return report;
}

// ------------------------------------------------------------
// Broker statement parsing → transactions
// ------------------------------------------------------------

export interface ParsedTransaction {
    date: string;
    type: TransactionType;
    market: Market;
    /** Empty when the statement only printed a company name — see `name`. */
    ticker: string;
    /** Company name as printed on the statement; used to look the ticker up. */
    name: string;
    price: number;
    quantity: number;
    fee: number;
    tax: number;
    /** null = the statement didn't state a rate; caller must source it elsewhere. */
    exchangeRate: number | null;
    note: string;
}

// Constrains the model's output shape (enums, nullable rate) so it can't
// return prose, code fences or missing fields; rows are still validated below.
const STATEMENT_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            date: { type: 'STRING', description: 'YYYY-MM-DD' },
            type: { type: 'STRING', enum: ['BUY', 'SELL', 'DIVIDEND'] },
            market: { type: 'STRING', enum: ['TW', 'US', 'JP'] },
            ticker: { type: 'STRING', description: '確定的代號，不確定時為空字串' },
            name: { type: 'STRING', description: '對帳單上的股票名稱' },
            price: { type: 'NUMBER' },
            quantity: { type: 'NUMBER' },
            fee: { type: 'NUMBER' },
            tax: { type: 'NUMBER' },
            exchangeRate: { type: 'NUMBER', nullable: true },
            note: { type: 'STRING' },
        },
        required: ['date', 'type', 'market', 'ticker', 'name', 'price', 'quantity', 'fee', 'tax', 'exchangeRate', 'note'],
    },
};

function readJsonArray(raw: string): Record<string, unknown>[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        // Model occasionally wraps JSON in a code fence despite instructions
        const match = raw.match(/\[[\s\S]*\]/);
        if (!match) throw new AIError('AI 回應不是有效的 JSON');
        parsed = JSON.parse(match[0]);
    }
    if (!Array.isArray(parsed)) throw new AIError('AI 回應格式錯誤（不是陣列）');
    return parsed.filter(x => x && typeof x === 'object') as Record<string, unknown>[];
}

/** What a statement is read from: its text (account numbers are hidden first) or a picture. */
export type StatementSource = { text: string } | { image: StatementImage };
const sourceBlock = (source: StatementSource) => ('text' in source ? `內容：\n"""\n${maskIdentifiers(source.text)}\n"""` : '內容在附上的圖片裡。');
const imageOf = (source: StatementSource) => ('image' in source ? { image: source.image } : {});

const nullableNumber = { type: 'NUMBER', nullable: true };
const BANK_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: { date: { type: 'STRING' }, description: { type: 'STRING' }, out: { type: 'NUMBER' }, in: { type: 'NUMBER' }, balance: nullableNumber },
        required: ['date', 'description', 'out', 'in', 'balance'],
    },
};
const HOLDINGS_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            market: { type: 'STRING', enum: ['TW', 'US', 'JP'] }, ticker: { type: 'STRING' }, name: { type: 'STRING' }, quantity: { type: 'NUMBER' },
            avgCost: nullableNumber, price: nullableNumber, marketValue: nullableNumber,
        },
        required: ['market', 'ticker', 'name', 'quantity', 'avgCost', 'price', 'marketValue'],
    },
};
const numberOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 存摺 / bank statement lines, for layouts parseBankTable doesn't know and for photos. */
export async function parseBankWithAI(source: StatementSource): Promise<BankRow[]> {
    const raw = await generateWithGemini(PARSER_MODEL, 'parse', `把以下存摺或銀行交易明細逐列轉成 JSON 陣列，順序照原本：
[{"date":"YYYY-MM-DD","description":"摘要與備註","out":支出金額或 0,"in":存入金額或 0,"balance":該列餘額或 null}]

規則：
- 民國年要換成西元年（115 年 = 2026 年）。看不出年份就依前後列推斷。
- 照抄印出的數字，不要計算、不要修正；看不清楚的列略過，不要猜。
- 承上頁、結餘、合計、開戶資料等不是交易的列要忽略。
- 只輸出 JSON 陣列；沒有任何交易時輸出 []。

${sourceBlock(source)}`, { schema: BANK_SCHEMA, ...imageOf(source) });
    return readJsonArray(raw).flatMap((r): BankRow[] => {
        const date = parseDate(String(r.date));
        const out = Math.abs(numberOrNull(r.out) ?? 0), into = Math.abs(numberOrNull(r.in) ?? 0);
        return date && (out > 0) !== (into > 0) ? [{ date, description: String(r.description ?? '').trim(), out, in: into, balance: numberOrNull(r.balance) }] : [];
    });
}

/** 庫存市值表 rows, for layouts parseHoldingsTable doesn't know and for screenshots. */
export async function parseHoldingsWithAI(source: StatementSource): Promise<HoldingRow[]> {
    const raw = await generateWithGemini(PARSER_MODEL, 'parse', `把以下券商庫存（持股市值表）逐檔轉成 JSON 陣列：
[{"market":"TW|US|JP","ticker":"代號或空字串","name":"名稱","quantity":股數,"avgCost":每股成本或 null,"price":每股現價或 null,"marketValue":市值或 null}]

規則：
- quantity 是股數；單位是「張」時乘以 1000。
- ticker 只填畫面上印出的代號；只有名稱時留空字串，不要猜代號。
- 照抄印出的數字，沒有的欄位填 null，不要計算。
- 合計、小計、現金等不是持股的列要忽略。
- 只輸出 JSON 陣列；沒有任何持股時輸出 []。

${sourceBlock(source)}`, { schema: HOLDINGS_SCHEMA, ...imageOf(source) });
    return readJsonArray(raw).flatMap((r): HoldingRow[] => {
        const quantity = numberOrNull(r.quantity) ?? 0;
        const market = String(r.market).toUpperCase();
        const ticker = String(r.ticker ?? '').trim().toUpperCase(), name = String(r.name ?? '').trim();
        if (quantity <= 0 || !['TW', 'US', 'JP'].includes(market) || (!ticker && !name)) return [];
        return [{ market: market as Market, ticker, name, quantity, avgCost: numberOrNull(r.avgCost), price: numberOrNull(r.price), marketValue: numberOrNull(r.marketValue) }];
    });
}

export async function parseStatementText(statementText: string): Promise<ParsedTransaction[]> {
    const prompt = `你是一個對帳單解析器。請把以下券商對帳單內容解析成 JSON 陣列，每筆交易一個物件，格式：
[{"date":"YYYY-MM-DD","type":"BUY|SELL|DIVIDEND","market":"TW|US|JP","ticker":"代號或空字串","name":"股票名稱","price":每股價格數字,"quantity":股數數字,"fee":手續費數字,"tax":交易稅數字,"exchangeRate":對台幣匯率數字或 null,"note":"備註"}]

規則：
- 台股 market 為 "TW"、exchangeRate 為 1；美股 "US"；日股 "JP"。
- 美股／日股的 exchangeRate：只有在對帳單明確印出匯率欄位、或同時給了外幣金額與台幣結算金額可直接相除時才填；其餘一律填 null。嚴禁自行推測或套用常見匯率，寧可填 null 也不要猜。
- price／fee／tax 一律填原幣別金額（美股用 USD、日股用 JPY）；若對帳單只有台幣金額，仍請填外幣單價，不要自行換算成台幣。
- ticker 只填確定的代號（如 2330、AAPL、7203），不含公司名稱；name 填對帳單上的股票名稱（如 台積電、Apple Inc.）。
- 對帳單只印公司名、你不確定代號時，ticker 留空字串並把名稱填在 name，嚴禁用名稱充當代號、也不要猜代號。兩者都有就都填。
- 配息紀錄 type 用 "DIVIDEND"，price 填每股配息金額。
- 沒有的欄位填 0（fee/tax）或合理推斷；日期一律轉成 YYYY-MM-DD。
- 只輸出 JSON 陣列，不要其他文字。無法解析出任何交易時輸出 []。
- 內容可能是 CSV／TSV（第一列可能是欄位標題）、表格或自由文字；CSV 欄位名稱請按語意對應，非交易列（標題、小計、餘額）要忽略。

對帳單內容：
"""
${maskIdentifiers(statementText)}
"""`;

    const raw = await generateWithGemini(PARSER_MODEL, 'parse', prompt, { schema: STATEMENT_SCHEMA });

    const parsed = readJsonArray(raw);

    const valid: ParsedTransaction[] = [];
    for (const t of parsed) {
        if (!t || typeof t !== 'object') continue;
        const type = String(t.type).toUpperCase();
        const market = String(t.market).toUpperCase();
        if (!['BUY', 'SELL', 'DIVIDEND'].includes(type)) continue;
        if (!['TW', 'US', 'JP'].includes(market)) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(t.date))) continue;
        const price = Number(t.price);
        const quantity = Number(t.quantity);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) continue;

        const ticker = t.ticker == null ? '' : String(t.ticker).toUpperCase().trim();
        const name = typeof t.name === 'string' ? t.name.trim() : '';
        if (!ticker && !name) continue; // nothing identifies the security

        const m = market as Market;
        valid.push({
            date: String(t.date),
            type: type as TransactionType,
            market: m,
            ticker,
            name,
            price,
            quantity,
            fee: Number(t.fee) || 0,
            tax: Number(t.tax) || 0,
            // A rate the model invented (or a TWD total mistaken for a rate) is
            // worse than none — the import flow fills nulls from historical quotes.
            exchangeRate: m === 'TW' ? 1 : (isPlausibleFxRate(m, t.exchangeRate) ? Number(t.exchangeRate) : null),
            note: typeof t.note === 'string' ? t.note : '',
        });
    }
    return valid;
}

// ------------------------------------------------------------
// Revenue by geography (estimates; no free source has segment data)
// ------------------------------------------------------------

export interface RevenueGeoRequest { market: Market; ticker: string; name?: string }

// Through agy a batch takes about a minute (search included) of the 150 s it gets
const REVENUE_GEO_BATCH = 5;
/** Set once grounding fails this session (its free quota is small), so later batches skip it */
let groundingUnavailable = false;

/**
 * Asks Gemini (with Google Search grounding, so it can read recent annual
 * reports) for each holding's revenue split by region. Grounding can't be
 * combined with JSON mode, so the answer is parsed leniently.
 */
export async function estimateRevenueGeography(items: RevenueGeoRequest[]): Promise<Record<string, RevenueGeoEntry>> {
    const out: Record<string, RevenueGeoEntry> = {};
    for (let i = 0; i < items.length; i += REVENUE_GEO_BATCH) {
        const batch = items.slice(i, i + REVENUE_GEO_BATCH);
        const list = batch.map(b => `- ${b.ticker}（${b.market === 'TW' ? '台股' : b.market === 'JP' ? '日股' : '美股'}${b.name ? `，${b.name}` : ''}）`).join('\n');
        const prompt = `以下是一些上市公司或 ETF。請依各公司最近一個會計年度的年報（10-K、20-F、有価証券報告書、台灣年報）中依地區揭露的營收，估計營收地區分布。
ETF 請以成分股權重加權估計整體營收地區分布。年報沒有細分的地區請合理分配到最接近的區域，無法判斷的放 OTHER。

區域代碼（只能用這些）：US（美國）、CN（中國大陸與香港）、TW（台灣）、JP（日本）、EU（歐洲，含英國）、APAC（其他亞太，含韓國、東南亞、印度、澳洲）、OTHER（其他地區）。

${list}

只回傳 JSON 陣列，不要其他文字，格式：
[{"ticker":"代號","fiscalYear":"資料年度，例如 2025","regions":{"US":0.42,"CN":0.18,"OTHER":0.40}}]
regions 的數值是比例，加總為 1。`;
        let text: string | null = null;
        if (!groundingUnavailable) {
            try {
                text = await generateWithGemini(REPORT_MODEL, 'geography', prompt, { search: true });
            } catch (error) {
                // Search grounding has its own (small) free quota: fall back to the model's own knowledge
                if (!(error instanceof AIError) || error.isMissingKey) throw error;
                groundingUnavailable = true;
            }
        }
        text ??= await generateWithGemini(REPORT_MODEL, 'geography', prompt, { json: true });
        Object.assign(out, parseRevenueGeoResponse(text, batch.map(b => b.ticker), localISODate()));
    }
    return out;
}

// ------------------------------------------------------------
// News digest (the 新聞 page): headlines only, never amounts
// ------------------------------------------------------------

const DIGEST_HEADLINES = 40;

export async function summarizeNews(scope: NewsScope, articles: NewsArticle[], holdings: { ticker: string; name?: string; weight: number }[]): Promise<NewsSummary> {
    const picked = articles.slice(0, DIGEST_HEADLINES);
    if (picked.length === 0) throw new AIError('沒有可摘要的新聞');
    const list = picked.map((a, i) => `[${i + 1}] ${new Date(a.published).toISOString().slice(0, 10)}｜${a.source}｜${a.tickers.length ? `${a.tickers.join(',')}｜` : ''}${a.title}`).join('\n');
    const held = holdings.slice(0, 15).map(h => `${h.ticker}${h.name ? `（${h.name}）` : ''} ${(h.weight * 100).toFixed(1)}%`).join('、');
    const prompt = `你是投資新聞編輯。以下是近期來自 Reuters、Bloomberg、經濟日報、日本経済新聞等機構的新聞標題（只有標題）。
${scope === 'holdings' ? `使用者的持股（代號與權重）：${held}` : '這是大盤與總體經濟新聞（台股、日股、美股）。'}

${list}

請用繁體中文寫一份簡短摘要，格式：
## 重點
3–5 點最重要的事，每點一句，結尾用 [編號] 標出依據的新聞。
${scope === 'holdings' ? '## 持股\n每檔有新聞的持股一句話（沒有新聞的不要寫），結尾標 [編號]。\n' : ''}## 需留意
1–3 點可能的風險或接下來要注意的事件，結尾標 [編號]。

規則：只根據標題，不要補充標題沒有的數字或事實；不要給買賣建議；公司名、產品名、專有名詞與術語保留原文；不用 emoji。`;
    const text = await generateWithGemini(REPORT_MODEL, 'news', prompt);
    return {
        date: localISODate(),
        text,
        sources: picked.map((a, i) => ({ n: i + 1, title: a.title, source: a.source, link: a.link })),
        generatedAt: Date.now(),
    };
}
