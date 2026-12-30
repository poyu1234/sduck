import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { summarizeNews, AIError, toAgyPrompt } from './ai';

// The Gemini route comes from the settings; each block picks one
const route = vi.hoisted(() => ({ transport: 'api' as 'agy' | 'api', agyModel: 'auto' }));
vi.mock('./dataStore', async importOriginal => {
    const actual = await importOriginal<typeof import('./dataStore')>();
    return { ...actual, getStoreData: () => ({ ...actual.getStoreData(), settings: { gemini_transport: route.transport, agy_model: route.agyModel } }) };
});

// services/api.ts reads its persisted cache from localStorage on import; give it an empty one
vi.hoisted(() => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
    };
});

const article = { id: 'a', title: '甲公司營收創新高', source: '經濟日報', sourceKey: 'udn-money', published: Date.UTC(2026, 10, 10), link: 'https://x', category: 'earnings' as const, tickers: ['1111'] };
const ok = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const fail = (status: number, message: string) => new Response(JSON.stringify({ error: { code: status, message } }), { status });

afterEach(() => vi.unstubAllGlobals());

describe('Gemini model degradation (API key)', () => {
    beforeEach(() => { route.transport = 'api'; });

    it('walks down the chain past overloaded and retired models', async () => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            const model = url.match(/models\/([^:]+)/)![1];
            calls.push(model);
            if (model === 'gemini-3.5-flash-lite') return fail(503, 'This model is currently experiencing high demand.');
            if (model === 'gemini-3.1-flash-lite') return fail(404, 'This model is no longer available to new users');
            return ok('[]');
        }));
        // statement parsing prefers 3.1 Flash Lite
        const { parseStatementText } = await import('./ai');
        await parseStatementText('x').catch(() => undefined);
        expect(calls.slice(0, 3)).toEqual(['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash']);
    });

    it('moves to the backup model on quota errors, then skips the exhausted one', async () => {
        const calls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            calls.push(url.match(/models\/([^:]+)/)![1]);
            return url.includes('/gemini-3.5-flash:') ? fail(429, 'You exceeded your current quota') : ok('## 重點\n- 測試');
        }));
        const first = await summarizeNews('market', [article], []);
        expect(first.text).toContain('測試');
        expect(calls).toEqual(['gemini-3.5-flash', 'gemini-3.6-flash']);
        await summarizeNews('market', [article], []);
        expect(calls.slice(2)).toEqual(['gemini-3.6-flash']); // 3.5 is cooling down
    });

    it('does not retry errors every model would repeat', async () => {
        const fetchMock = vi.fn(async () => fail(400, 'Invalid JSON payload received'));
        vi.stubGlobal('fetch', fetchMock);
        await expect(summarizeNews('holdings', [article], [])).rejects.toBeInstanceOf(AIError);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('reads the middleware 503 as a missing key, not an overload', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'GEMINI_API_KEY not configured in .env.local' }), { status: 503 })));
        await expect(summarizeNews('holdings', [article], [])).rejects.toMatchObject({ isMissingKey: true });
    });
});

describe('Gemini through agy', () => {
    beforeEach(() => { route.transport = 'agy'; });
    const agyOk = (text: string, structured?: unknown) => new Response(JSON.stringify({ text, ...(structured !== undefined ? { structured } : {}), durationSeconds: 3 }), { status: 200 });

    it('sends the prompt and the model for the task to the agy endpoint', async () => {
        const bodies: Record<string, unknown>[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            expect(url).toBe('/api/agy/generate');
            bodies.push(JSON.parse(String(init?.body)));
            return agyOk('## 重點\n- 由 agy');
        }));
        const result = await summarizeNews('market', [article], []);
        expect(result.text).toContain('由 agy');
        expect(bodies).toHaveLength(1);
        expect(bodies[0]).toMatchObject({ model: 'gemini-helium-medium' });
        expect(String(bodies[0].prompt)).toContain('甲公司營收創新高');
        expect(bodies[0].search).toBeUndefined();
    });

    it('parses statements with the parsing model and unwraps a top-level array schema', async () => {
        const bodies: Record<string, unknown>[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
            bodies.push(JSON.parse(String(init?.body)));
            return agyOk('{}', { items: [{ date: '2026-01-02', type: 'BUY', market: 'TW', ticker: '1111', name: '甲', price: 10, quantity: 1000, fee: 0, tax: 0, exchangeRate: 1, note: '' }] });
        }));
        const { parseStatementText } = await import('./ai');
        const parsed = await parseStatementText('x');
        expect(bodies[0]).toMatchObject({ model: 'gemini-helium-high', schema: { type: 'object', required: ['items'] } });
        expect(JSON.stringify(bodies[0].schema)).not.toMatch(/"(ARRAY|OBJECT|STRING|NUMBER)"|nullable/);
        expect(parsed[0]).toMatchObject({ ticker: '1111', quantity: 1000 });
        const items = (bodies[0].schema as { properties: { items: { type: string; items: { type: string; properties: Record<string, { type: unknown }> } } } }).properties.items;
        expect(items.type).toBe('array');
        expect(items.items.type).toBe('object');
        expect(items.items.properties.date.type).toBe('string');
    });

    it('moves to the backup agy model when the first one is busy', async () => {
        const models: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
            const model = JSON.parse(String(init?.body)).model;
            models.push(model);
            return model === 'gemini-helium-medium'
                ? new Response(JSON.stringify({ error: 'model is overloaded', kind: 'overloaded' }), { status: 502 })
                : agyOk('## 重點\n- 備用');
        }));
        const result = await summarizeNews('holdings', [article], []);
        expect(result.text).toContain('備用');
        expect(models).toEqual(['gemini-helium-medium', 'gemini-4-neon-medium']);
    });

    it('falls back to the API key when agy is not installed', async () => {
        const urls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            urls.push(url);
            return url === '/api/agy/generate'
                ? new Response(JSON.stringify({ error: '找不到 agy', kind: 'unavailable' }), { status: 503 })
                : ok('## 重點\n- 由 API');
        }));
        const result = await summarizeNews('market', [{ ...article, id: 'b' }], []);
        expect(result.text).toContain('由 API');
        expect(urls[0]).toBe('/api/agy/generate');
        expect(urls[1]).toMatch(/^\/api\/gemini\//);
    });

    it('shows the agy problem, not the missing key, when neither works', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/agy/generate'
            ? new Response(JSON.stringify({ error: '找不到 agy（Antigravity CLI）', kind: 'unavailable' }), { status: 503 })
            : new Response(JSON.stringify({ error: 'GEMINI_API_KEY not configured in .env.local' }), { status: 503 }))));
        await expect(summarizeNews('market', [article], [])).rejects.toThrow(/找不到 agy/);
    });

    it('folds instructions and earlier turns into one prompt', () => {
        const prompt = toAgyPrompt({ system: '你是顧問', turns: [{ role: 'user', text: '問一' }, { role: 'model', text: '答一' }, { role: 'user', text: '問二' }], json: true });
        expect(prompt).toContain('## 指示\n你是顧問');
        expect(prompt).toContain('[使用者]\n問一');
        expect(prompt).toContain('[助理]\n答一');
        expect(prompt).toContain('## 這次的請求\n問二');
        expect(prompt).toContain('只回傳 JSON');
        expect(toAgyPrompt({ turns: [{ role: 'user', text: '只有一句' }] })).toBe('只有一句');
    });
});
