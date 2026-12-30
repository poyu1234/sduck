import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { List, ListOrdered, MessageCircle, Send, SlidersHorizontal, Sparkles, Square, Trash2, X } from 'lucide-react';
import type { PortfolioSummary, Transaction } from '../types';
import { useCollection, useSetting } from '../services/dataStore';
import { chatWithClaude, CLAUDE_EFFORT_LABELS, CLAUDE_MODEL_LABELS, fetchClaudeStatus, TOOL_LABELS } from '../services/claudeAdvisor';
import { AGY_MODEL_CHOICES, AGY_MODELS, CLAUDE_EFFORT_CHOICES, CLAUDE_MODEL_CHOICES, GEMINI_MODEL_CHOICES, GEMINI_TRANSPORTS, type GeminiModelChoice } from '../types/data';
import { AGY_LABELS, AGY_TASK_MODELS, agyLabel, agyModelFor, GEMINI_HINTS, GEMINI_LABELS, type GeminiTask } from '../utils/modelFallback';
import { insertNewline, toggleList, type TextEdit } from '../utils/textEditing';
import { generateId } from '../utils/id';
import { buildAdvisorContext, chatWithGemini, AIError } from '../services/ai';
import type { ChatMessage } from '../services/ai';
import { MarkdownText } from './ui/MarkdownText';
import { ledgerPromptContext } from '../utils/ledgerPrompt';
import { buildLedgerEntries } from '../utils/ledgerTrades';
import { localTime } from '../utils/ledger';

interface AdvisorChatProps {
    summary: PortfolioSummary;
    transactions: Transaction[];
    /** The app mode: in 生活記帳 the answers lean on the ledger */
    mode?: 'invest' | 'ledger';
}

/** One-click questions shown on an empty conversation, per mode. */
const STARTERS = {
    invest: ['我的投資組合目前表現如何？', '哪些持股的風險最集中？'],
    ledger: ['分析這個月的支出，跟上個月比哪裡變多了？', '照目前速度，本月預算會不會超支？', '誰還欠我錢？有沒有拖很久的？', '帳務檢查有哪些需要處理的問題？'],
} as const;

const STORED_MESSAGE_LIMIT = 40;
const PROVIDER_LABEL = { claude: 'Claude', gemini: 'Gemini' } as const;
const TASK_NAMES: Record<GeminiTask, string> = { review: '週／月檢討', chat: '顧問聊天', geography: '營收地區估算', stock: '個股報告', parse: '匯入解析', news: '新聞摘要' };
/** "週／月檢討 Neon（高）；顧問聊天、營收地區估算 Neon（中）；…" */
const AGY_TASK_SUMMARY = AGY_MODELS
    .map(m => `${(Object.keys(TASK_NAMES) as GeminiTask[]).filter(t => AGY_TASK_MODELS[t] === m).map(t => TASK_NAMES[t]).join('、')}用 ${AGY_LABELS[m].replace('Gemini ', '')}`)
    .join('；') + '。';
const GEMINI_MODEL_LABELS = Object.fromEntries(GEMINI_MODEL_CHOICES.map(m => [m, GEMINI_HINTS[m] ? `${GEMINI_LABELS[m]}（${GEMINI_HINTS[m]}）` : GEMINI_LABELS[m]])) as Record<GeminiModelChoice, string>;
const INPUT_MAX_HEIGHT = 160;
const selectClass = 'w-full text-xs rounded-md border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50';
/** First word of a picker label, for the footer ("Sonnet", "低"). */
const shortLabel = (label: string) => label.split('（')[0];
/** A stored choice, or the fallback if it isn't (or is no longer) offered. */
const oneOf = <T extends string,>(value: string, choices: readonly T[], fallback: T): T =>
    (choices as readonly string[]).includes(value) ? value as T : fallback;

export const AdvisorChat: React.FC<AdvisorChatProps> = ({ summary, transactions, mode = 'invest' }) => {
    const [open, setOpen] = useState(false);
    // Shared through the SQLite store, so every browser sees one conversation
    const [messages, setMessages] = useCollection('chatMessages');
    // Ledger data for the Gemini path (Claude reads it through MCP)
    const [ledgerAccounts] = useCollection('ledgerAccounts');
    const [ledgerEntries] = useCollection('ledgerEntries');
    const [ledgerBudgets] = useCollection('ledgerBudgets');
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Set when Claude failed and Gemini answered instead */
    const [notice, setNotice] = useState<string | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    // Claude (local CLI + Sduck MCP tools) or Gemini (portfolio summary in the prompt)
    const [provider, setProvider] = useSetting('advisor_provider');
    const [claudeAvailable, setClaudeAvailable] = useState<boolean | null>(null);
    const activeProvider = provider === 'claude' && claudeAvailable !== false ? 'claude' : 'gemini';
    // Live progress of a streaming Claude reply
    const [liveText, setLiveText] = useState('');
    const [toolsUsed, setToolsUsed] = useState<string[]>([]);
    const [lastDuration, setLastDuration] = useState<number | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    // Model / effort, shared across browsers like the provider
    const [storedClaudeModel, setClaudeModel] = useSetting('advisor_claude_model');
    const [storedClaudeEffort, setClaudeEffort] = useSetting('advisor_claude_effort');
    const [storedGeminiModel, setGeminiModel] = useSetting('advisor_gemini_model');
    const claudeModel = oneOf(storedClaudeModel, CLAUDE_MODEL_CHOICES, 'default');
    const claudeEffort = oneOf(storedClaudeEffort, CLAUDE_EFFORT_CHOICES, 'default');
    const geminiModel = oneOf(storedGeminiModel, GEMINI_MODEL_CHOICES, 'gemini-3.5-flash');
    // How Gemini is reached: the local agy CLI (Google login) or the API key
    const [storedTransport, setTransport] = useSetting('gemini_transport');
    const [storedAgyModel, setAgyModel] = useSetting('agy_model');
    const transport = oneOf(storedTransport, GEMINI_TRANSPORTS, 'agy');
    const agyModel = oneOf(storedAgyModel, AGY_MODEL_CHOICES, 'auto');
    const geminiActiveLabel = transport === 'agy' ? `${agyLabel(agyModelFor('chat', agyModel))}，agy` : GEMINI_MODEL_LABELS[geminiModel];
    const [showOptions, setShowOptions] = useState(false);
    // Input editing: IME composition state, and the selection to restore after an edit
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const composingRef = useRef(false);
    const pendingSelection = useRef<[number, number] | null>(null);

    useEffect(() => {
        if (!open || claudeAvailable !== null) return;
        fetchClaudeStatus().then(s => setClaudeAvailable(s.available));
    }, [open, claudeAvailable]);

    useEffect(() => () => abortRef.current?.abort(), []);

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    }, [messages, sending, open, liveText, toolsUsed]);

    // Grow the input with its content, and put the caret back after a programmatic edit
    useLayoutEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
        if (pendingSelection.current) {
            el.setSelectionRange(...pendingSelection.current);
            pendingSelection.current = null;
        }
    }, [input, open]);

    const applyEdit = (edit: TextEdit) => {
        pendingSelection.current = [edit.selectionStart, edit.selectionEnd];
        setInput(edit.value);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key !== 'Enter') return;
        // Enter that picks an IME candidate (注音/倉頡/拼音) must not send. Chrome flags it
        // with isComposing; Safari ends the composition first and reports keyCode 229.
        if (e.nativeEvent.isComposing || composingRef.current || e.keyCode === 229) return;
        e.preventDefault();
        const el = e.currentTarget;
        if (e.shiftKey || e.ctrlKey || e.altKey) applyEdit(insertNewline(el.value, el.selectionStart, el.selectionEnd));
        else handleSend();
    };

    const handleToggleList = (kind: 'bullet' | 'number') => {
        const el = inputRef.current;
        if (!el) return;
        applyEdit(toggleList(el.value, el.selectionStart, el.selectionEnd, kind));
        el.focus();
    };

    const send = async (history: ChatMessage[]) => {
        setSending(true);
        setError(null);
        setNotice(null);
        setLiveText('');
        setToolsUsed([]);
        setLastDuration(null);
        const controller = new AbortController();
        abortRef.current = controller;
        const askGemini = () => {
            const context = buildAdvisorContext(summary, transactions);
            const ledger = mode === 'ledger'
                ? `\n\n${ledgerPromptContext({ accounts: ledgerAccounts, entries: buildLedgerEntries({ entries: ledgerEntries, accounts: ledgerAccounts, trades: transactions }), budgets: ledgerBudgets, fx: { USD: summary.fxRateUSD, JPY: summary.fxRateJPY }, today: localTime().slice(0, 10) })}\n使用者目前在生活記帳模式，問題沒有特別說明時以生活記帳為主。`
                : '';
            return chatWithGemini(history, context + ledger, geminiModel);
        };
        try {
            let reply: string;
            if (activeProvider === 'claude') {
                try {
                    const result = await chatWithClaude(history, {
                        signal: controller.signal,
                        model: claudeModel,
                        effort: claudeEffort,
                        focus: mode,
                        onEvent: event => {
                            if (event.type === 'tool') {
                                setToolsUsed(prev => (prev.includes(event.name) ? prev : [...prev, event.name]));
                                setLiveText(''); // text before a lookup is just "let me check"
                            } else if (event.type === 'text') {
                                setLiveText(prev => prev + event.text);
                            }
                        },
                    });
                    reply = result.text;
                    setLastDuration(result.durationMs);
                } catch (claudeError) {
                    // Degrade to Gemini for this answer (it gets a portfolio summary instead of tools)
                    if (controller.signal.aborted) throw claudeError;
                    const claudeMessage = claudeError instanceof Error ? claudeError.message.slice(0, 80) : '未知錯誤';
                    setLiveText('');
                    setToolsUsed([]);
                    try {
                        reply = await askGemini();
                    } catch (geminiError) {
                        throw new Error(`Claude：${claudeMessage}；改用 Gemini 也失敗：${geminiError instanceof Error ? geminiError.message : '未知錯誤'}`);
                    }
                    setNotice(`Claude 這次沒有回答（${claudeMessage}），改由 ${geminiActiveLabel} 回答。`);
                }
            } else {
                reply = await askGemini();
            }
            // Functional update: another browser may have added messages meanwhile
            setMessages(prev => [...prev, { id: generateId(), role: 'model' as const, text: reply, ts: Date.now() }].slice(-STORED_MESSAGE_LIMIT));
        } catch (e) {
            if (controller.signal.aborted) setError('已停止回覆。');
            else setError(e instanceof AIError || e instanceof Error ? e.message : '回覆失敗，請稍後重試。');
        } finally {
            abortRef.current = null;
            setSending(false);
            setLiveText('');
        }
    };

    const handleSend = (preset?: string) => {
        const text = (preset ?? input).trim();
        if (!text || sending) return;
        const history: ChatMessage[] = [...messages, { id: generateId(), role: 'user' as const, text, ts: Date.now() }].slice(-STORED_MESSAGE_LIMIT);
        setMessages(prev => [...prev, history[history.length - 1]].slice(-STORED_MESSAGE_LIMIT));
        if (preset === undefined) setInput('');
        send(history);
    };

    const handleRetry = () => {
        if (sending || messages.length === 0 || messages[messages.length - 1].role !== 'user') return;
        send(messages);
    };

    const handleClear = () => {
        if (window.confirm('確定清除對話紀錄？（所有瀏覽器共用同一份）')) {
            abortRef.current?.abort();
            setMessages([]);
            setError(null);
        }
    };

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                title={mode === 'ledger' ? 'AI 記帳助理' : 'AI 投資助理'}
                aria-label={mode === 'ledger' ? 'AI 記帳助理' : 'AI 投資助理'}
                className={`fixed bottom-[4.5rem] right-4 lg:bottom-5 lg:right-5 z-50 w-12 h-12 rounded-full ${mode === 'ledger' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'} text-white shadow-lg flex items-center justify-center transition-colors`}
            >
                <MessageCircle size={22} />
            </button>
        );
    }

    return (
        <div className="fixed bottom-[4.5rem] right-4 lg:bottom-5 lg:right-5 z-50 w-[min(24rem,calc(100vw-2.5rem))] h-[min(32rem,70vh)] flex flex-col rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            {/* Header */}
            <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center gap-2">
                <Sparkles size={16} className="text-amber-500" />
                <span className="font-semibold text-sm text-gray-800 dark:text-gray-100">{mode === 'ledger' ? 'AI 記帳助理' : 'AI 投資助理'}</span>
                <div className="flex-1" />
                <div className="flex rounded-md border border-gray-200 dark:border-gray-600 overflow-hidden text-[11px]" role="group" aria-label="回答來源">
                    {(['claude', 'gemini'] as const).map(p => {
                        const unavailable = p === 'claude' && claudeAvailable === false;
                        return (
                            <button
                                key={p}
                                onClick={() => setProvider(p)}
                                disabled={sending || unavailable}
                                title={p === 'claude'
                                    ? (unavailable ? '找不到本機的 claude 指令（Claude Code CLI）' : '本機 Claude Code，會自己查詢你的持股與交易（用你的 Claude 方案額度）')
                                    : 'Gemini，附上投資組合摘要回答（預設經本機 agy 用 Google 登入，失敗時用 GEMINI_API_KEY）'}
                                className={`px-2 py-0.5 ${activeProvider === p
                                    ? 'bg-blue-600 text-white'
                                    : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40'}`}
                            >
                                {PROVIDER_LABEL[p]}
                            </button>
                        );
                    })}
                </div>
                <button
                    onClick={() => setShowOptions(v => !v)}
                    title="模型與思考強度"
                    aria-expanded={showOptions}
                    className={`p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-700 ${showOptions ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200'}`}
                >
                    <SlidersHorizontal size={15} />
                </button>
                <button onClick={handleClear} title="清除紀錄" className="p-1.5 rounded text-gray-500 dark:text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-gray-700">
                    <Trash2 size={15} />
                </button>
                <button onClick={() => setOpen(false)} title="關閉" className="p-1.5 rounded text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700">
                    <X size={16} />
                </button>
            </div>

            {showOptions && (
                <div className="px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 text-xs text-gray-500 dark:text-gray-400 space-y-2">
                    {activeProvider === 'claude' ? (
                        <>
                            <div className="grid grid-cols-2 gap-2">
                                <label className="space-y-1">
                                    <span>模型</span>
                                    <select value={claudeModel} onChange={e => setClaudeModel(oneOf(e.target.value, CLAUDE_MODEL_CHOICES, 'default'))} disabled={sending} className={selectClass}>
                                        {CLAUDE_MODEL_CHOICES.map(m => <option key={m} value={m}>{CLAUDE_MODEL_LABELS[m]}</option>)}
                                    </select>
                                </label>
                                <label className="space-y-1">
                                    <span>思考強度</span>
                                    <select value={claudeEffort} onChange={e => setClaudeEffort(oneOf(e.target.value, CLAUDE_EFFORT_CHOICES, 'default'))} disabled={sending} className={selectClass}>
                                        {CLAUDE_EFFORT_CHOICES.map(v => <option key={v} value={v}>{CLAUDE_EFFORT_LABELS[v]}</option>)}
                                    </select>
                                </label>
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">「預設」沿用 Claude Code 的設定。強度越高越慢、用掉越多方案額度。</div>
                        </>
                    ) : null}
                    {activeProvider === 'claude' && <div className="pt-1 text-[11px] font-medium text-gray-500 dark:text-gray-400">Gemini（Claude 失敗時的備用，以及新聞摘要、個股報告、對帳單解析等）</div>}
                    <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                            <span>Gemini 連線</span>
                            <select value={transport} onChange={e => setTransport(oneOf(e.target.value, GEMINI_TRANSPORTS, 'agy'))} disabled={sending} className={selectClass}>
                                <option value="agy">agy（Google 登入）</option>
                                <option value="api">API key</option>
                            </select>
                        </label>
                        <label className="space-y-1">
                            <span>模型</span>
                            {transport === 'agy' ? (
                                <select value={agyModel} onChange={e => setAgyModel(oneOf(e.target.value, AGY_MODEL_CHOICES, 'auto'))} disabled={sending} className={selectClass}>
                                    {AGY_MODEL_CHOICES.map(m => <option key={m} value={m}>{m === 'auto' ? '自動（依功能分配）' : `全部用 ${AGY_LABELS[m]}`}</option>)}
                                </select>
                            ) : (
                                <select value={geminiModel} onChange={e => setGeminiModel(oneOf(e.target.value, GEMINI_MODEL_CHOICES, 'gemini-3.5-flash'))} disabled={sending} className={selectClass}>
                                    {GEMINI_MODEL_CHOICES.map(m => <option key={m} value={m}>{GEMINI_MODEL_LABELS[m]}</option>)}
                                </select>
                            )}
                        </label>
                    </div>
                    {transport === 'agy' && agyModel === 'auto' && (
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">{AGY_TASK_SUMMARY}</div>
                    )}
                    <div className="text-[11px] text-gray-500 dark:text-gray-400">
                        {transport === 'agy'
                            ? 'agy 用這台電腦的 Antigravity CLI 登入與額度，不需要 API key；它在隔離的資料夾執行，不能讀寫檔案、執行指令或用你的 MCP。agy 無法使用時，自動改用 API key。'
                            : 'API key 走 .env.local 的 GEMINI_API_KEY，免費額度有限；忙碌或額度用完時會換備用模型。'}
                    </div>
                </div>
            )}

            {/* Messages */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
                {messages.length === 0 && !sending && (
                    <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-gray-500 dark:text-gray-400 px-4">
                        <MessageCircle size={28} className="opacity-40" />
                        <div className="text-sm">{mode === 'ledger' ? '問我關於你的收支、預算、借貸的問題' : '問我關於你的投資組合的任何問題'}</div>
                        <div className="flex flex-col gap-1.5 mt-1 w-full">
                            {STARTERS[mode].map(q => (
                                <button key={q} onClick={() => handleSend(q)} className="text-xs text-left px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">{q}</button>
                            ))}
                        </div>
                    </div>
                )}
                {messages.map((m, i) => (
                    m.role === 'user' ? (
                        <MarkdownText
                            key={`${m.ts}-${i}`}
                            text={m.text}
                            className="privacy-blur ml-auto max-w-[85%] w-fit rounded-2xl rounded-br-sm bg-blue-600 text-white px-3 py-2 text-sm"
                        />
                    ) : (
                        <MarkdownText
                            key={`${m.ts}-${i}`}
                            text={m.text}
                            className="privacy-blur mr-auto max-w-[85%] rounded-2xl rounded-bl-sm bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 px-3 py-2 text-sm"
                        />
                    )
                ))}
                {sending && (
                    <div className="mr-auto max-w-[85%] space-y-1">
                        {toolsUsed.length > 0 && (
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 px-1">
                                已查詢：{toolsUsed.map(t => TOOL_LABELS[t] ?? t).join('、')}
                            </div>
                        )}
                        {liveText ? (
                            <MarkdownText
                                text={liveText}
                                className="privacy-blur rounded-2xl rounded-bl-sm bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 px-3 py-2 text-sm"
                            />
                        ) : (
                            <div className="rounded-2xl rounded-bl-sm bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 px-3 py-2 text-sm animate-pulse">
                                {activeProvider === 'claude' ? (toolsUsed.length > 0 ? '整理中…' : '查詢資料中…') : '思考中…'}
                            </div>
                        )}
                    </div>
                )}
                {notice && !error && <div className="text-xs text-amber-600 dark:text-amber-400">{notice}</div>}
                {error && (
                    <div className="text-xs text-red-500 flex items-center gap-2">
                        <span className="flex-1">{error}</span>
                        <button onClick={handleRetry} className="underline shrink-0">重試</button>
                    </div>
                )}
            </div>

            {/* Input */}
            <div className="border-t border-gray-200 dark:border-gray-700 p-2 flex gap-1 items-end">
                <textarea
                    ref={inputRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onCompositionStart={() => { composingRef.current = true; }}
                    onCompositionEnd={() => { composingRef.current = false; }}
                    placeholder="輸入訊息…（Enter 送出，Shift/Ctrl+Enter 換行）"
                    style={{ maxHeight: INPUT_MAX_HEIGHT }}
                    className="flex-1 resize-none overflow-y-auto text-sm px-2 py-1.5 bg-transparent text-gray-800 dark:text-gray-100 placeholder-gray-400 focus:outline-none"
                />
                {([['bullet', List, '項目符號清單'], ['number', ListOrdered, '編號清單']] as const).map(([kind, Icon, label]) => (
                    <button
                        key={kind}
                        type="button"
                        // keep the textarea's focus and selection
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => handleToggleList(kind)}
                        title={`${label}（套用到選取的行）`}
                        aria-label={label}
                        className="p-2 rounded-md text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                    >
                        <Icon size={15} />
                    </button>
                ))}
                {sending && activeProvider === 'claude' ? (
                    <button
                        onClick={() => abortRef.current?.abort()}
                        title="停止回覆"
                        className="p-2 rounded-md bg-gray-500 text-white hover:bg-gray-600"
                    >
                        <Square size={15} />
                    </button>
                ) : (
                    <button
                        onClick={() => handleSend()}
                        disabled={sending || !input.trim()}
                        className="p-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none"
                    >
                        <Send size={15} />
                    </button>
                )}
            </div>
            <div className="px-3 pb-1.5 text-[10px] text-gray-500 dark:text-gray-400 text-center">
                由 {activeProvider === 'claude'
                    ? `Claude（${[claudeModel !== 'default' && shortLabel(CLAUDE_MODEL_LABELS[claudeModel]), claudeEffort !== 'default' && `強度${shortLabel(CLAUDE_EFFORT_LABELS[claudeEffort])}`].filter(Boolean).join('・') || '預設'}，本機登入，唯讀）`
                    : shortLabel(geminiActiveLabel)} 回答
                {lastDuration !== null && `｜上則 ${Math.round(lastDuration / 1000)} 秒`}
                ｜AI 回覆僅供參考，非投資建議
            </div>
        </div>
    );
};
