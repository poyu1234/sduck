import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAdvisorArgs, buildAdvisorPrompt, HISTORY_LIMIT, isRoutineId, parseStreamLine, pickOption, READ_TOOLS, routineInstructions, stripFrontmatter, WRITE_TOOLS } from './claudeAdvisor';
import { CLAUDE_EFFORT_CHOICES, CLAUDE_MODEL_CHOICES } from '../src/types/data';
import type { ChatMessage } from '../src/types';

const msg = (role: ChatMessage['role'], text: string, ts: number): ChatMessage => ({ id: String(ts), role, text, ts });

describe('buildAdvisorPrompt', () => {
    it('sends a first question as-is', () => {
        expect(buildAdvisorPrompt([msg('user', '我有哪些持股？', 1)])).toBe('我有哪些持股？');
    });

    it('wraps earlier turns as a transcript and keeps only the recent ones', () => {
        const history = Array.from({ length: 20 }, (_, i) => msg(i % 2 ? 'model' : 'user', `m${i}`, i));
        const prompt = buildAdvisorPrompt([...history, msg('user', '那美股呢？', 99)]);
        expect(prompt).toContain('[顧問]\nm19');
        expect(prompt).not.toContain(`m${20 - HISTORY_LIMIT}\n`); // dropped
        expect(prompt.endsWith('使用者的新問題：\n那美股呢？')).toBe(true);
    });

    it('refuses when the last message is not a question', () => {
        expect(() => buildAdvisorPrompt([msg('model', 'hi', 1)])).toThrow();
        expect(() => buildAdvisorPrompt([])).toThrow();
    });
});

describe('buildAdvisorArgs', () => {
    const args = buildAdvisorArgs({ mcp: { command: 'node', args: ['tsx', 'mcp.ts'], dbPath: '/db' }, today: '2026-10-29' });
    const after = (flag: string) => args.slice(args.indexOf(flag) + 1);

    it('locks Claude down to the Sduck read tools', () => {
        expect(after('--tools')[0]).toBe('');
        expect(args).toContain('--strict-mcp-config');
        expect(after('--permission-prompts')[0]).toBe('none');
        for (const t of READ_TOOLS) expect(args).toContain(`mcp__sduck__${t}`);
        const disallowed = after('--disallowedTools');
        for (const t of WRITE_TOOLS) expect(disallowed).toContain(`mcp__sduck__${t}`);
        expect(args).not.toContain('--dangerously-skip-permissions');
    });

    it('points the MCP server at the same database', () => {
        const config = JSON.parse(after('--mcp-config')[0]);
        expect(config.mcpServers.sduck).toMatchObject({ command: 'node', args: ['tsx', 'mcp.ts'], env: { SDUCK_DB: '/db' } });
        expect(args).not.toContain('--model');
        expect(args).not.toContain('--effort');
    });

    it('passes a chosen model and effort', () => {
        const chosen = buildAdvisorArgs({ mcp: { command: 'node', args: [], dbPath: '/db' }, today: '2026-11-03', model: 'sonnet', effort: 'low' });
        expect(chosen.slice(chosen.indexOf('--model'), chosen.indexOf('--model') + 2)).toEqual(['--model', 'sonnet']);
        expect(chosen.slice(chosen.indexOf('--effort'), chosen.indexOf('--effort') + 2)).toEqual(['--effort', 'low']);
    });

    it('only accepts listed choices from the browser', () => {
        expect(pickOption('opus', CLAUDE_MODEL_CHOICES)).toBe('opus');
        expect(pickOption('default', CLAUDE_MODEL_CHOICES)).toBeUndefined();
        expect(pickOption('--dangerously-skip-permissions', CLAUDE_EFFORT_CHOICES)).toBeUndefined();
        expect(pickOption(3, CLAUDE_EFFORT_CHOICES)).toBeUndefined();
    });
});

describe('parseStreamLine', () => {
    it('maps tool calls, text deltas and the final result', () => {
        expect(parseStreamLine(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'mcp__sduck__list_holdings' } } })))
            .toEqual({ type: 'tool', name: 'list_holdings' });
        expect(parseStreamLine(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '目前' } } })))
            .toEqual({ type: 'text', text: '目前' });
        expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '完整回覆', duration_ms: 1234 })))
            .toEqual({ type: 'done', text: '完整回覆', durationMs: 1234 });
    });

    it('reports failed runs and ignores everything else', () => {
        expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true }))?.type).toBe('error');
        expect(parseStreamLine(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'x' } } }))).toBeNull();
        expect(parseStreamLine(JSON.stringify({ type: 'system', subtype: 'init' }))).toBeNull();
        expect(parseStreamLine('not json')).toBeNull();
    });
});

describe('advisor tool lists and routines', () => {
    it('every tool the MCP server registers is either allowed (read) or disallowed (write)', () => {
        const source = fs.readFileSync(path.join(__dirname, 'mcp', 'index.ts'), 'utf8');
        const registered = [...source.matchAll(/registerTool\('([a-z_]+)'/g)].map(m => m[1]);
        expect(registered.length).toBeGreaterThan(30);
        for (const name of registered) expect([...READ_TOOLS, ...WRITE_TOOLS]).toContain(name);
        expect(READ_TOOLS.filter(t => (WRITE_TOOLS as string[]).includes(t))).toEqual([]);
    });

    it('reads a routine from its skill file without the frontmatter', () => {
        expect(stripFrontmatter('---\nname: x\ndescription: y\n---\n# 標題\n內容\n')).toBe('# 標題\n內容');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sduck-skill-'));
        fs.mkdirSync(path.join(root, '.claude', 'skills', 'sduck-review'), { recursive: true });
        fs.writeFileSync(path.join(root, '.claude', 'skills', 'sduck-review', 'SKILL.md'), '---\nname: sduck-review\n---\n1. 先叫 performance_review\n');
        const text = routineInstructions(root, 'review-month');
        expect(text).toContain('月檢討');
        expect(text).toContain('period = month');
        expect(text).toContain('1. 先叫 performance_review');
        expect(text).not.toContain('name: sduck-review');
        expect(isRoutineId('review-week')).toBe(true);
        expect(isRoutineId('toString')).toBe(false);
        const args = buildAdvisorArgs({ mcp: { command: 'node', args: [], dbPath: '/db' }, today: '2026-10-29', routine: text });
        expect(args[args.indexOf('--system-prompt') + 1]).toContain('先叫 performance_review');
    });
});
