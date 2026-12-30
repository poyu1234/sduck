import { describe, expect, it } from 'vitest';
import { rankCommands, type Command } from './commandSearch';

const cmd = (id: string, label: string, group: string, over: Partial<Command> = {}): Command => ({ id, label, group, run: () => {}, ...over });
const all = [
    cmd('p1', '資產總覽', '頁面'), cmd('p2', '策略工具', '頁面', { keywords: '再平衡 壓力測試' }),
    cmd('h1', 'AAPL', '持股', { detail: 'Apple Inc', onlyWhenSearching: true }), cmd('h2', '2330', '持股', { detail: '台積電', onlyWhenSearching: true }),
    cmd('a1', '更新報價', '動作'),
];
const ids = (q: string) => rankCommands(all, q).map(c => c.id);

describe('rankCommands', () => {
    it('lists pages and actions for an empty query, holdings only when searching', () => {
        expect(ids('')).toEqual(['p1', 'p2', 'a1']);
        expect(ids('aap')).toEqual(['h1']);
    });
    it('searches names and hidden keywords, and puts the best group first', () => {
        expect(ids('台積')).toEqual(['h2']);
        expect(ids('壓力')).toEqual(['p2']);
        const mixed = [cmd('x', '含報價的頁', '頁面'), cmd('y', '報價', '動作')];
        expect(rankCommands(mixed, '報價').map(c => c.id)).toEqual(['y', 'x']);
    });
    it('needs every word to match', () => {
        expect(ids('apple aapl')).toEqual(['h1']);
        expect(ids('apple 台積')).toEqual([]);
    });
});
