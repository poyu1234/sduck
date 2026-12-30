import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGY_AGENTS, AGY_SETTINGS, buildAgyArgs, isAgyModel, parseAgyOutput, prepareWorkspace } from './agyGemini';

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('agy lockdown', () => {
    it('runs the no-tool agent with every rule-governed action denied', () => {
        const args = buildAgyArgs({ prompt: '寫摘要', model: 'gemini-4-neon-medium' });
        expect(after(args, '-p')).toBe('寫摘要');
        expect(after(args, '--agent')).toBe('sduck-text');
        expect(after(args, '--model')).toBe('gemini-4-neon-medium');
        expect(after(args, '--mode')).toBe('plan');
        expect(after(args, '--output-format')).toBe('json');
        expect(args).toContain('--disable-slash-commands');
        expect(args).not.toContain('--dangerously-skip-permissions');
        expect(args).not.toContain('--json-schema');
        const settings = JSON.parse(after(args, '--settings'));
        expect(settings.toolPermission).toBe('strict');
        for (const rule of ['command(*)', 'write_file(*)', 'read_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)']) {
            expect(settings.permissions.deny).toContain(rule);
        }
        expect(settings.permissions.allow).toBeUndefined();
        expect(AGY_SETTINGS.toolPermission).not.toBe('always-proceed');
    });

    it('uses the search agent only when asked, and passes a schema through', () => {
        const args = buildAgyArgs({ prompt: 'x', model: 'gemini-helium-high', search: true, schema: { type: 'object' } });
        expect(after(args, '--agent')).toBe('sduck-search');
        expect(JSON.parse(after(args, '--json-schema'))).toEqual({ type: 'object' });
    });

    it('declares each agent\'s tools explicitly: finish only, or web search and finish', () => {
        expect(AGY_AGENTS['sduck-text']).toMatch(/^tools: \[finish\]$/m);
        expect(AGY_AGENTS['sduck-search']).toMatch(/^tools: \[search_web, finish\]$/m);
        for (const body of Object.values(AGY_AGENTS)) {
            expect(body).toMatch(/^mainAgent: true$/m);
            expect(body).toMatch(/^subagent: false$/m);
        }
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sduck-agy-test-'));
        prepareWorkspace(dir);
        const plugin = path.join(dir, '.agents', 'plugins', 'sduck');
        expect(JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8'))).toEqual({ name: 'sduck' });
        expect(fs.readFileSync(path.join(plugin, 'agents', 'sduck-text.md'), 'utf8')).toBe(AGY_AGENTS['sduck-text']);
        expect(fs.readdirSync(dir)).toEqual(['.agents']); // nothing else for the agent to find
    });

    it('only accepts listed models (they become CLI args)', () => {
        expect(isAgyModel('gemini-4-neon-medium')).toBe(true);
        expect(isAgyModel('gemini-4-neon-medium --dangerously-skip-permissions')).toBe(false);
        expect(isAgyModel(undefined)).toBe(false);
    });
});

describe('parseAgyOutput', () => {
    const envelope = (over: Record<string, unknown>) => JSON.stringify({ conversation_id: 'c', status: 'SUCCESS', response: '', duration_seconds: 2.5, num_turns: 1, usage: {}, ...over });

    it('returns the response, or the structured output as JSON', () => {
        expect(parseAgyOutput(envelope({ response: '## 重點\n- 測試\n' }))).toEqual({ ok: true, text: '## 重點\n- 測試', durationSeconds: 2.5 });
        const structured = parseAgyOutput(envelope({ response: '{"items":[]}', structured_output: { items: [{ ticker: '1111' }] } }));
        expect(structured).toMatchObject({ ok: true, structured: { items: [{ ticker: '1111' }] }, text: '{"items":[{"ticker":"1111"}]}' });
    });

    it('classifies failures so the client can move on or stop', () => {
        expect(parseAgyOutput(envelope({ status: 'ERROR', error: 'invalid model selection "x"' }))).toMatchObject({ ok: false, kind: 'retired' });
        expect(parseAgyOutput(envelope({ status: 'ERROR', error: 'RESOURCE_EXHAUSTED: quota' }))).toMatchObject({ ok: false, kind: 'quota' });
        expect(parseAgyOutput(envelope({ status: 'ERROR', error: 'model is overloaded' }))).toMatchObject({ ok: false, kind: 'overloaded' });
        expect(parseAgyOutput(envelope({ response: '' }))).toMatchObject({ ok: false, kind: 'overloaded' });
        expect(parseAgyOutput('', 'Error: authentication required')).toMatchObject({ ok: false, kind: 'fatal' });
        expect(parseAgyOutput('not json')).toMatchObject({ ok: false, kind: 'overloaded' });
    });
});
