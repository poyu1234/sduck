// ------------------------------------------------------------
// Advisor chat answered by the local Claude Code CLI (see
// server/claudeAdvisor.ts). Claude looks up the portfolio itself through
// the Sduck MCP tools, so nothing but the conversation is sent.
// ------------------------------------------------------------

import type { ChatMessage } from '../types';
import type { AdvisorEvent } from '../types/advisor';
import type { ClaudeEffortChoice, ClaudeModelChoice } from '../types/data';

export type { AdvisorEvent };

/** Picker labels; values are CLI aliases (resolve to the latest of each family). */
export const CLAUDE_MODEL_LABELS: Record<ClaudeModelChoice, string> = {
    default: '預設',
    fable: 'Fable（最強，額度另計）',
    opus: 'Opus',
    sonnet: 'Sonnet（較快）',
    haiku: 'Haiku（最快）',
};

export const CLAUDE_EFFORT_LABELS: Record<ClaudeEffortChoice, string> = {
    default: '預設',
    low: '低（最快）',
    medium: '中',
    high: '高',
    xhigh: '很高',
    max: '最高（最慢）',
};

/** zh-TW labels for the tool-activity line. */
export const TOOL_LABELS: Record<string, string> = {
    portfolio_summary: '投資組合總覽',
    list_holdings: '持股明細',
    list_trades: '交易紀錄',
    realized_pl: '已實現損益',
    list_notes: '觀察日誌',
    query_sql: '資料庫查詢',
    list_bonds: '債券',
    ledger_overview: '記帳總覽',
    ledger_month: '月度收支',
    list_ledger_entries: '記帳明細',
    ledger_accounts: '帳戶餘額',
    ledger_debts: '借貸',
    ledger_checks: '帳務檢查',
    ledger_recurring: '固定收支',
    list_splits: '股票分割',
    list_theses: '投資論點',
    theses_due: '到期的論點',
    performance_review: '績效檢討',
    dividend_health: '存股健檢',
    market_regime: '市場狀態',
    pre_trade_check: '交易前檢查',
    rebalance_plan: '再平衡試算',
};

/** Routines the server runs from .claude/skills (server/claudeAdvisor.ts ROUTINES). */
export type AdvisorRoutine = 'review-week' | 'review-month';

export async function fetchClaudeStatus(): Promise<{ available: boolean; version?: string }> {
    try {
        const response = await fetch('/api/claude/status');
        return response.ok ? await response.json() : { available: false };
    } catch {
        return { available: false };
    }
}

/**
 * Ask Claude; `onEvent` sees tool calls and text chunks as they stream.
 * Resolves with the final reply, rejects with a user-facing message.
 */
export async function chatWithClaude(
    messages: ChatMessage[],
    { onEvent, signal, model = 'default', effort = 'default', focus = 'invest', routine }: {
        onEvent?: (event: AdvisorEvent) => void;
        signal?: AbortSignal;
        model?: ClaudeModelChoice;
        effort?: ClaudeEffortChoice;
        /** Which mode the question comes from (the server leans the answer that way) */
        focus?: 'invest' | 'ledger';
        /** Run a routine: the server appends its skill instructions to the system prompt */
        routine?: AdvisorRoutine;
    } = {}
): Promise<{ text: string; durationMs: number }> {
    const response = await fetch('/api/claude/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messages.map(({ role, text, ts, id }) => ({ id, role, text, ts })), model, effort, focus, ...(routine ? { routine } : {}) }),
        signal,
    });
    if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error ?? `HTTP ${response.status}`);
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (value) buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            const event = JSON.parse(line) as AdvisorEvent;
            if (event.type === 'error') throw new Error(event.message);
            if (event.type === 'done') return { text: event.text, durationMs: event.durationMs };
            onEvent?.(event);
        }
        if (done) break;
    }
    throw new Error('Claude 沒有回覆就結束了');
}
