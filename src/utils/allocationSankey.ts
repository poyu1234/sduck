import type { Holding, StockAnalysis } from '../types';
import { CATEGORY_COLORS, CATEGORY_LABELS, computeSectorRows } from './sectors';
import { OTHER } from './palette';

// Portfolio → sector → industry → holding, as Sankey nodes and links (TWD).
// ETFs are looked through (`computeSectorRows`): the part of an ETF in each
// sector flows through an "ETF 成分" industry node into the ETF itself, so
// one ETF node can collect several sectors.

export type SankeyNodeKind = 'root' | 'category' | 'industry' | 'holding';

export interface SankeyNode {
    name: string;
    kind: SankeyNodeKind;
    /** sector / asset-class key (CATEGORY_COLORS), for the colour */
    category: string;
    color: string;
    value: number; // TWD flowing through the node
    ticker?: string;
}

export interface AllocationSankey {
    nodes: SankeyNode[];
    links: { source: number; target: number; value: number }[];
    total: number;
}

const CASH_COLOR = OTHER;
/** Single stocks smaller than this share of the total are folded into one node per industry. */
const SMALL = 0.01;

export function buildAllocationSankey({ holdings, analysis, bondTickers, cash }: {
    holdings: Holding[];
    analysis: Record<string, StockAnalysis>;
    bondTickers: ReadonlySet<string>;
    /** cash per currency in TWD; non-positive amounts are skipped */
    cash: { currency: string; valueTWD: number }[];
}): AllocationSankey | null {
    const market = holdings.filter(h => !bondTickers.has(h.ticker) && h.marketValueTWD > 0);
    const bonds = holdings.filter(h => bondTickers.has(h.ticker) && h.marketValueTWD > 0);
    const cashRows = cash.filter(c => c.valueTWD > 0);
    const total = [...market, ...bonds].reduce((s, h) => s + h.marketValueTWD, 0) + cashRows.reduce((s, c) => s + c.valueTWD, 0);
    if (total <= 0) return null;

    const nodes: SankeyNode[] = [{ name: '投資組合', kind: 'root', category: '', color: OTHER, value: total }];
    const links: AllocationSankey['links'] = [];
    const index = new Map<string, number>();
    const node = (key: string, make: () => Omit<SankeyNode, 'value'>) => {
        let i = index.get(key);
        if (i === undefined) {
            i = nodes.length;
            nodes.push({ ...make(), value: 0 });
            index.set(key, i);
        }
        return i;
    };
    const flow = (source: number, target: number, value: number) => {
        if (value <= 0) return;
        const existing = links.find(l => l.source === source && l.target === target);
        if (existing) existing.value += value;
        else links.push({ source, target, value });
        nodes[target].value += value;
    };
    const categoryNode = (category: string) => node(`c:${category}`, () => ({
        name: CATEGORY_LABELS[category] ?? category, kind: 'category', category, color: CATEGORY_COLORS[category] ?? CASH_COLOR,
    }));
    const industryNode = (category: string, industry: string) => node(`i:${category}:${industry}`, () => ({
        name: industry, kind: 'industry', category, color: CATEGORY_COLORS[category] ?? CASH_COLOR,
    }));
    const holdingNode = (ticker: string, category: string) => node(`h:${ticker}`, () => ({
        name: ticker, kind: 'holding', category, color: CATEGORY_COLORS[category] ?? CASH_COLOR, ticker,
    }));

    const { rows } = computeSectorRows(market, analysis);
    // Look-through tables are approximate and may not sum to exactly 1: scale each
    // holding's parts back to its market value so the flows add up to the total
    const partSum = new Map<string, number>();
    for (const row of rows) for (const part of row.constituents) partSum.set(part.ticker, (partSum.get(part.ticker) ?? 0) + part.value);
    const valueOf = new Map(market.map(h => [h.ticker, h.marketValueTWD]));
    for (const row of rows) {
        for (const part of row.constituents) part.value *= (valueOf.get(part.ticker) ?? 0) / (partSum.get(part.ticker) || 1);
        row.value = row.constituents.reduce((t, part) => t + part.value, 0);
    }
    // Small single stocks per industry, folded after the loop
    const small = new Map<string, { category: string; industry: string; value: number; tickers: string[] }>();
    for (const row of rows) {
        const c = categoryNode(row.category);
        flow(0, c, row.value);
        for (const part of row.constituents) {
            const fund = row.category === 'Bonds' || row.category === 'Hedge';
            const industry = part.isEtfPortion
                ? (fund ? 'ETF' : 'ETF 成分')
                : (analysis[part.ticker]?.industry || '未分類');
            const i = industryNode(row.category, industry);
            flow(c, i, part.value);
            if (!part.isEtfPortion && part.value / total < SMALL) {
                const key = `${row.category}:${industry}`;
                const s = small.get(key) ?? { category: row.category, industry, value: 0, tickers: [] };
                s.value += part.value;
                s.tickers.push(part.ticker);
                small.set(key, s);
                continue;
            }
            flow(i, holdingNode(part.ticker, row.category), part.value);
        }
    }
    for (const [key, s] of small) {
        const i = index.get(`i:${key}`)!;
        const target = s.tickers.length === 1
            ? holdingNode(s.tickers[0], s.category)
            : node(`h:small:${key}`, () => ({ name: `其他 ${s.tickers.length} 檔`, kind: 'holding', category: s.category, color: CATEGORY_COLORS[s.category] ?? CASH_COLOR }));
        flow(i, target, s.value);
    }

    if (bonds.length > 0) {
        const c = categoryNode('Bonds');
        const i = industryNode('Bonds', '個別債券');
        for (const b of bonds) {
            flow(0, c, b.marketValueTWD);
            flow(c, i, b.marketValueTWD);
            flow(i, holdingNode(b.ticker, 'Bonds'), b.marketValueTWD);
        }
    }

    if (cashRows.length > 0) {
        const c = node('c:cash', () => ({ name: '現金', kind: 'category', category: 'cash', color: CASH_COLOR }));
        for (const row of cashRows) {
            flow(0, c, row.valueTWD);
            const i = node(`i:cash:${row.currency}`, () => ({ name: row.currency, kind: 'industry', category: 'cash', color: CASH_COLOR }));
            flow(c, i, row.valueTWD);
        }
    }

    return { nodes, links, total };
}
