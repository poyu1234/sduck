// ------------------------------------------------------------
// Advisor chat through the local Claude Code CLI (`claude -p`).
//
// The dev middleware runs `claude` as a subprocess — the same pattern as
// curl: async spawn, no shell — so it uses this machine's Claude login
// and no API key lives in the app. Claude gets the Sduck MCP server
// (server/mcp) with read-only tools and looks the numbers up itself
// instead of receiving a portfolio dump in the prompt.
//
// Lockdown, all enforced by CLI flags:
//   --tools ""             no built-in tools (no file reads, no Bash)
//   --strict-mcp-config    only the Sduck server, not the user's others
//   --allowedTools         the read tools; writes are --disallowedTools
//   --permission-prompts none  anything else is denied, never asked
//   --setting-sources project  run in an empty temp dir, so no user
//                          settings, hooks or plugins load
//
//   GET  /api/claude/status → { available, version? }
//   POST /api/claude/chat   { messages, model?, effort?, focus?, routine? } → NDJSON stream of AdvisorEvent
// ------------------------------------------------------------

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChatMessage } from '../src/types';
import type { AdvisorEvent } from '../src/types/advisor';
import { CLAUDE_EFFORT_CHOICES, CLAUDE_MODEL_CHOICES } from '../src/types/data';
import { stripFrontmatter } from '../src/utils/markdown';

export { stripFrontmatter };

const MCP_PREFIX = 'mcp__sduck__';
export const READ_TOOLS = [
    'portfolio_summary', 'list_holdings', 'list_bonds', 'list_trades', 'realized_pl', 'list_notes', 'query_sql', 'list_splits',
    'ledger_overview', 'ledger_month', 'list_ledger_entries', 'ledger_accounts', 'ledger_debts', 'ledger_checks', 'ledger_recurring',
    'list_theses', 'theses_due', 'performance_review', 'dividend_health', 'market_regime', 'pre_trade_check', 'rebalance_plan',
];
export const WRITE_TOOLS = [
    'add_trades', 'update_trade', 'delete_trade', 'save_note', 'set_cash', 'add_split', 'save_bond',
    'add_ledger_entries', 'update_ledger_entry', 'delete_ledger_entry',
    'save_thesis', 'review_thesis', 'close_thesis',
];
/** Which side of the app the question comes from */
export type AdvisorFocus = 'invest' | 'ledger';

/** Turns of history resent per question (`claude -p` is stateless). */
export const HISTORY_LIMIT = 12;
const TIMEOUT_MS = 180_000;

export function advisorSystemPrompt(today: string, focus: AdvisorFocus = 'invest'): string {
    return `你是使用者的個人財務顧問，透過 sduck 工具查詢他本機的投資紀錄（台股、美股、日股與海外債券）與生活記帳（日常收支、帳戶、信用卡、借貸、預算、存錢筒），金額以新台幣計。
規則：
- 用繁體中文精簡回答（預設 200 字內，除非使用者要求詳細），不要使用表情符號。
- 格式只用簡單的 Markdown：粗體、### 小標、- 清單、1. 編號清單。不要用表格或程式碼區塊。
- 數字一律先用工具查，不要猜；損益、成本、XIRR 用 portfolio_summary / list_holdings / realized_pl，這些已套用 app 的平均成本與歷史匯率計算。債券的殖利率、存續期間、配息與到期現金流用 list_bonds（債券的 quantity 是面額，價格是面額的比例）。query_sql 只在其他工具不夠用時使用。
- 生活記帳：總資產與本月概況用 ledger_overview，月度分析（分類、與上月及三個月平均比較、最大筆支出）用 ledger_month，明細用 list_ledger_entries，借貸用 ledger_debts，帳戶餘額用 ledger_accounts，帳務合理性用 ledger_checks，固定收支（薪資、訂閱、到期未記的項目）用 ledger_recurring。分類名稱照使用者資料原樣使用。分析支出時指出變化最大的分類與具體的大額支出，並對照預算。
- 投資流程：投資論點（為什麼持有、什麼情況代表看錯、檢討日）用 list_theses / theses_due，期間績效與流程遵守用 performance_review，存股健檢用 dividend_health，各市場多空與建議股票水位用 market_regime，評估一筆買進用 pre_trade_check，依使用者設定的目標比重算要買賣多少用 rebalance_plan。dividend_health 與 market_regime 是 app 算好的快照，daysOld 太大時提醒使用者到 app 重新整理。
- 報價是 app 上次更新的價格（回應中的 quotesAsOf），時間較舊或 priceMissing 時要提醒。你沒有即時行情與新聞。
- 你只能讀取資料，不能新增或修改交易、記帳與投資論點；使用者要記錄或更新時，請他在 app 裡操作。
- 回答屬參考資訊，非投資建議；只在給出方向性看法時提醒一次。
${focus === 'ledger' ? '使用者目前在「生活記帳」模式，問題沒有特別說明時，以生活記帳的資料為主。\n' : ''}今天日期：${today}`;
}

/** Routines the chat may ask for: a skill under .claude/skills whose SKILL.md
 *  is appended to the system prompt (the same file Claude Code uses). */
export const ROUTINES = {
    'review-week': { skill: 'sduck-review', label: '週檢討', period: 'week' },
    'review-month': { skill: 'sduck-review', label: '月檢討', period: 'month' },
} as const;
export type RoutineId = keyof typeof ROUTINES;
export const isRoutineId = (v: unknown): v is RoutineId => typeof v === 'string' && Object.hasOwn(ROUTINES, v);


/** System-prompt addition for a routine, read from the skill file each time (edits apply without a restart). */
export function routineInstructions(projectRoot: string, id: RoutineId): string {
    const routine = ROUTINES[id];
    const body = stripFrontmatter(fs.readFileSync(path.join(projectRoot, '.claude', 'skills', routine.skill, 'SKILL.md'), 'utf8'));
    return `這次是例行的「${routine.label}」（period = ${routine.period}）。照下面的流程做，篇幅以流程要求為準，不受 200 字限制；你沒有寫入工具，流程裡的寫入步驟改成列出建議，請使用者在 app 裡操作。\n\n${body}`;
}

/** Prior turns as a transcript, then the new question (last user message). */
export function buildAdvisorPrompt(messages: ChatMessage[]): string {
    const recent = messages.slice(-HISTORY_LIMIT);
    const question = recent[recent.length - 1];
    if (!question || question.role !== 'user') throw new Error('the last message must be the user\'s question');
    const history = recent.slice(0, -1);
    if (history.length === 0) return question.text;
    const transcript = history.map(m => `[${m.role === 'user' ? '使用者' : '顧問'}]\n${m.text}`).join('\n\n');
    return `以下是先前的對話（由舊到新），供你理解脈絡：\n\n${transcript}\n\n---\n使用者的新問題：\n${question.text}`;
}

export interface McpLaunch {
    command: string; // node
    args: string[];  // tsx cli + server/mcp/index.ts
    dbPath: string;
}

/** A requested model/effort, if it is one of the allowed choices (they become CLI args). */
export function pickOption<T extends string>(value: unknown, choices: readonly T[]): T | undefined {
    return typeof value === 'string' && value !== 'default' && (choices as readonly string[]).includes(value) ? value as T : undefined;
}

export function buildAdvisorArgs({ mcp, today, model, effort, focus, routine }: { mcp: McpLaunch; today: string; model?: string; effort?: string; focus?: AdvisorFocus; routine?: string }): string[] {
    const mcpConfig = {
        mcpServers: {
            sduck: { command: mcp.command, args: mcp.args, env: { SDUCK_DB: mcp.dbPath, NODE_NO_WARNINGS: '1' } },
        },
    };
    return [
        '-p',
        '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--no-session-persistence',
        '--setting-sources', 'project',
        '--system-prompt', advisorSystemPrompt(today, focus) + (routine ? `\n\n${routine}` : ''),
        '--tools', '',
        '--mcp-config', JSON.stringify(mcpConfig),
        '--strict-mcp-config',
        '--allowedTools', ...READ_TOOLS.map(t => MCP_PREFIX + t),
        '--disallowedTools', ...WRITE_TOOLS.map(t => MCP_PREFIX + t),
        '--permission-prompts', 'none',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
    ];
}

/** One stream-json line from `claude -p` → the event the browser cares about. */
export function parseStreamLine(line: string): AdvisorEvent | null {
    let m: Record<string, unknown>;
    try {
        m = JSON.parse(line);
    } catch {
        return null;
    }
    if (m.type === 'stream_event') {
        const event = m.event as { type?: string; content_block?: { type?: string; name?: string }; delta?: { type?: string; text?: string } };
        if (event?.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
            const name = event.content_block.name ?? '';
            return { type: 'tool', name: name.startsWith(MCP_PREFIX) ? name.slice(MCP_PREFIX.length) : name };
        }
        if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
            return { type: 'text', text: event.delta.text };
        }
        return null;
    }
    if (m.type === 'result') {
        const durationMs = typeof m.duration_ms === 'number' ? m.duration_ms : 0;
        if (m.subtype === 'success' && !m.is_error && typeof m.result === 'string') {
            return { type: 'done', text: m.result, durationMs };
        }
        const detail = typeof m.result === 'string' && m.result ? m.result : String(m.subtype ?? 'unknown error');
        return { type: 'error', message: `Claude 回覆失敗：${detail}` };
    }
    return null;
}

// ---------------- HTTP handler ----------------

function findClaudeBinary(): string {
    if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
    // The dev server may run with a PATH that lacks the installer's default location
    const local = path.join(os.homedir(), '.local', 'bin', 'claude');
    return fs.existsSync(local) ? local : 'claude';
}

const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
};

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

export function createClaudeAdvisorApi({ projectRoot, dbPath, today }: { projectRoot: string; dbPath: string; today: () => string }) {
    const bin = findClaudeBinary();
    const mcp: McpLaunch = {
        command: process.execPath,
        args: [path.join(projectRoot, 'node_modules/tsx/dist/cli.mjs'), path.join(projectRoot, 'server/mcp/index.ts')],
        dbPath,
    };
    // An empty working directory: nothing for Claude Code to discover there
    const cwd = path.join(os.tmpdir(), 'sduck-advisor');

    let status: { available: boolean; version?: string; checkedAt: number } | null = null;
    const checkStatus = () => new Promise<{ available: boolean; version?: string }>(resolve => {
        // Cache a positive answer for the server's lifetime, a negative one for a minute
        if (status && (status.available || Date.now() - status.checkedAt < 60_000)) return resolve(status);
        execFile(bin, ['--version'], { timeout: 15_000 }, (error, stdout) => {
            status = error
                ? { available: false, checkedAt: Date.now() }
                : { available: true, version: stdout.trim(), checkedAt: Date.now() };
            resolve(status);
        });
    });

    return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
        const url = (req.url ?? '').split('?')[0];
        if (!url.startsWith('/api/claude/')) return false;

        if (req.method === 'GET' && url === '/api/claude/status') {
            const { available, version } = await checkStatus();
            send(res, 200, { available, version });
            return true;
        }
        if (req.method !== 'POST' || url !== '/api/claude/chat') {
            send(res, 404, { error: 'not found' });
            return true;
        }

        let prompt: string;
        let model: string | undefined;
        let effort: string | undefined;
        let focus: AdvisorFocus = 'invest';
        let routine: string | undefined;
        try {
            const body = JSON.parse(await readBody(req)) as { messages?: ChatMessage[]; model?: unknown; effort?: unknown; focus?: unknown; routine?: unknown };
            if (body.focus === 'ledger') focus = 'ledger';
            if (body.routine !== undefined) {
                if (!isRoutineId(body.routine)) throw new Error(`unknown routine ${String(body.routine)}`);
                routine = routineInstructions(projectRoot, body.routine);
            }
            prompt = buildAdvisorPrompt(Array.isArray(body.messages) ? body.messages : []);
            model = pickOption(body.model, CLAUDE_MODEL_CHOICES) ?? (process.env.SDUCK_ADVISOR_MODEL || undefined);
            effort = pickOption(body.effort, CLAUDE_EFFORT_CHOICES);
        } catch (error) {
            send(res, 400, { error: error instanceof Error ? error.message : String(error) });
            return true;
        }

        fs.mkdirSync(cwd, { recursive: true });
        const child = spawn(bin, buildAdvisorArgs({ mcp, today: today(), model, effort, focus, routine }), { cwd, stdio: ['pipe', 'pipe', 'pipe'] });

        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        const emit = (event: AdvisorEvent) => { if (!res.writableEnded) res.write(JSON.stringify(event) + '\n'); };

        let finished = false;
        let stderr = '';
        let buffer = '';
        const timer = setTimeout(() => {
            emit({ type: 'error', message: `Claude 超過 ${TIMEOUT_MS / 1000} 秒沒有完成，已中止` });
            child.kill('SIGTERM');
        }, TIMEOUT_MS);

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
            buffer += chunk;
            let nl: number;
            while ((nl = buffer.indexOf('\n')) >= 0) {
                const event = parseStreamLine(buffer.slice(0, nl));
                buffer = buffer.slice(nl + 1);
                if (!event) continue;
                if (event.type === 'done' || event.type === 'error') finished = true;
                emit(event);
            }
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-2000); });
        child.on('error', error => {
            finished = true;
            emit({ type: 'error', message: `無法執行 claude：${error.message}` });
        });
        child.on('close', code => {
            clearTimeout(timer);
            if (!finished) {
                console.error('[claude] exited without a result', code, stderr);
                emit({ type: 'error', message: `Claude 沒有回覆（exit ${code}）${stderr ? `：${stderr.trim().split('\n').pop()}` : ''}` });
            }
            res.end();
        });
        // The browser closed the chat or navigated away: stop spending tokens
        res.on('close', () => { if (child.exitCode === null) child.kill('SIGTERM'); });

        child.stdin.end(prompt);
        return true;
    };
}
