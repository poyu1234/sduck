import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    CandlestickSeries, CrosshairMode, HistogramSeries, LineSeries, LineStyle, PriceScaleMode, createChart, createSeriesMarkers,
    type IChartApi, type LogicalRange, type Time,
} from 'lightweight-charts';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { Holding, Transaction } from '../../types';
import type { Series } from '../../utils/riskMetrics';
import {
    aggregateBars, bollinger, epsOnDates, hasCandles, rsiSeries, sliceRange, smaSeries, tradeMarkers, trendChannel, type BarInterval,
} from '../../utils/chartIndicators';
import { fetchHistoricalSeries } from '../../services/api';
import { MARKET_BENCHMARK } from '../../hooks/useStockAnalysis';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { gainLossColors, useTheme } from '../../hooks/useTheme';
import { usePrivacy } from '../../hooks/usePrivacy';
import { benchmarkLabel } from '../../utils/benchmarks';
import { formatPercent, getColorClass } from '../../utils/format';
import { INVEST, OTHER, SERIES } from '../../utils/palette';
import { resolveColor } from '../../utils/canvasColor';
import { Segmented } from '../ui/Segmented';

const RANGES = [
    { value: '3m', label: '3M', days: 92 },
    { value: '6m', label: '6M', days: 183 },
    { value: '1y', label: '1Y', days: 366 },
    { value: '3y', label: '3Y', days: 1096 },
    { value: 'all', label: '全部', days: null },
] as const;
type RangeId = typeof RANGES[number]['value'];

const INTERVALS: { value: BarInterval; label: string }[] = [{ value: 'day', label: '日' }, { value: 'week', label: '週' }, { value: 'month', label: '月' }];

const MAS = [
    { id: 'ma5', n: 5, label: 'MA5', color: SERIES[3] },
    { id: 'ma20', n: 20, label: 'MA20', color: SERIES[1] },
    { id: 'ma60', n: 60, label: 'MA60', color: SERIES[2] },
    { id: 'ma120', n: 120, label: 'MA120', color: SERIES[4] },
    { id: 'ma240', n: 240, label: 'MA240', color: SERIES[6] },
] as const;

const BUY = SERIES[0];
const SELL = SERIES[4];
const OVERLAYS = [
    ...MAS.map(m => ({ id: m.id, label: m.label, color: m.color, hint: `${m.n} 根 K 棒的移動平均` })),
    { id: 'boll', label: '布林通道', color: SERIES[5], hint: '20 期均線 ± 2 個標準差' },
    { id: 'trend', label: '趨勢線', color: OTHER, hint: '所選期間內對數股價的線性迴歸與 ±2σ 通道' },
    { id: 'trades', label: '買賣點', color: BUY, hint: '自己的買入（▲）與賣出（▼）' },
    { id: 'cost', label: '平均成本', color: OTHER, hint: '目前持股的每股平均成本' },
    { id: 'volume', label: '成交量', color: OTHER, hint: '成交量（下方副圖）' },
    { id: 'rsi', label: 'RSI', color: SERIES[1], hint: '14 期 RSI（下方副圖）' },
    { id: 'eps', label: 'EPS', color: SERIES[4], hint: '各季 EPS（下方副圖）' },
    { id: 'bench', label: '對比大盤', color: SERIES[1], hint: '改成漲跌幅，和大盤從同一起點比較' },
] as const;
type OverlayId = typeof OVERLAYS[number]['id'];
const DEFAULT_OVERLAYS: OverlayId[] = ['ma20', 'ma60', 'trades', 'cost', 'volume'];
const PANE_HEIGHT = 84;

const compact = (v: number) => (v >= 1e8 ? `${(v / 1e8).toFixed(2)}億` : v >= 1e4 ? `${(v / 1e4).toFixed(1)}萬` : v.toLocaleString());

/** Changes whenever the page's theme class does: a canvas has to be redrawn with the new colors. */
function useThemeClass(): string {
    const [cls, setCls] = useState(document.documentElement.className);
    useEffect(() => {
        const observer = new MutationObserver(() => setCls(document.documentElement.className));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, []);
    return cls;
}

/**
 * Price chart of one holding: candles (or a line where the source gives only
 * closes) by day, week or month, volume, moving averages, Bollinger bands, a
 * regression channel, the user's own trades and cost, and RSI / quarterly EPS
 * in panes of their own. Drag to move, pinch or ⌘/Ctrl + wheel to zoom.
 */
export const StockChart: React.FC<{
    series: Series;
    holding: Holding;
    /** in today's shares */
    transactions: Transaction[];
    epsHistory: { date: string; eps: number }[];
}> = ({ series, holding, transactions, epsHistory }) => {
    const { colorMode } = useTheme();
    const amounts = usePrivacy();
    const themeClass = useThemeClass();
    const [rangeId, setRangeId] = useLocalStorage<RangeId>('sduck_chart_range', '1y');
    const [interval, setBarInterval] = useLocalStorage<BarInterval>('sduck_chart_interval', 'day');
    const [stored, setStored] = useLocalStorage<OverlayId[]>('sduck_chart_overlays', DEFAULT_OVERLAYS);
    const [tall, setTall] = useState(false);
    const [hover, setHover] = useState<number | null>(null);
    const box = useRef<HTMLDivElement>(null);
    // Where the user scrolled to survives switching an overlay
    const view = useRef<{ key: string; range: LogicalRange } | null>(null);
    const on = useMemo(() => new Set(stored.filter(id => OVERLAYS.some(o => o.id === id))), [stored]);
    const toggle = (id: OverlayId) => setStored(on.has(id) ? [...on].filter(x => x !== id) : [...on, id]);
    const range = RANGES.find(r => r.value === rangeId) ?? RANGES[2];

    const benchSymbol = MARKET_BENCHMARK[holding.market];
    const [bench, setBench] = useState<{ symbol: string; series: Series } | null>(null);
    const comparing = on.has('bench');
    useEffect(() => {
        if (!comparing || bench?.symbol === benchSymbol) return;
        let cancelled = false;
        fetchHistoricalSeries(benchSymbol, '5y').then(s => { if (!cancelled) setBench({ symbol: benchSymbol, series: s }); }).catch(() => {});
        return () => { cancelled = true; };
    }, [comparing, benchSymbol, bench]);
    const benchSeries = comparing && bench?.symbol === benchSymbol && bench.series.length > 1 ? bench.series : null;

    // Indicators use the whole history, so a 240-day average exists on a 1-year view
    const data = useMemo(() => {
        const daily = [...series].filter(p => Number.isFinite(p.close) && p.close > 0).sort((a, b) => a.date.localeCompare(b.date));
        const candles = hasCandles(daily);
        const bars = aggregateBars(daily, interval);
        const closes = bars.map(p => p.close);
        const dates = bars.map(p => p.date);
        const visible = sliceRange(bars, range.days);
        return {
            bars, dates, candles, closes,
            start: bars.length - visible.length,
            mas: MAS.map(m => smaSeries(closes, m.n)),
            bands: bollinger(closes),
            rsi: rsiSeries(closes),
            trend: trendChannel(visible.map(p => p.close)),
            markers: tradeMarkers(transactions, holding.ticker, holding.market, dates),
            eps: epsOnDates(epsHistory, dates),
            volume: bars.some(p => p.volume),
        };
    }, [series, interval, range.days, transactions, holding.ticker, holding.market, epsHistory]);

    const last = data.closes[data.closes.length - 1] ?? 0;
    const digits = last >= 1000 ? 0 : last >= 100 ? 1 : 2;
    const showVolume = on.has('volume') && data.volume;
    const showRsi = on.has('rsi');
    const showEps = on.has('eps') && data.eps.size > 0;
    const panes = [showVolume, showRsi, showEps].filter(Boolean).length;
    const height = (tall ? 520 : 330) + panes * PANE_HEIGHT;
    const cost = holding.averageCost;

    useEffect(() => {
        const el = box.current;
        const { bars, dates } = data;
        if (!el || bars.length < 2) return;
        const c = (v: string) => resolveColor(v);
        const alpha = (v: string, a: string) => (/^#[0-9a-f]{6}$/i.test(c(v)) ? c(v) + a : c(v));
        const { up, down } = gainLossColors(colorMode);
        const grid = c('var(--viz-grid)');
        const chart: IChartApi = createChart(el, {
            autoSize: true,
            layout: {
                background: { color: 'transparent' }, textColor: c('var(--viz-axis)'), fontSize: 11,
                fontFamily: getComputedStyle(document.body).fontFamily, attributionLogo: false,
                panes: { separatorColor: grid, separatorHoverColor: grid },
            },
            grid: { vertLines: { visible: false }, horzLines: { color: grid } },
            crosshair: { mode: CrosshairMode.Normal },
            rightPriceScale: { borderVisible: false, mode: benchSeries ? PriceScaleMode.Percentage : PriceScaleMode.Normal },
            timeScale: { borderVisible: false, minBarSpacing: 0.4, rightOffset: 2 },
            localization: { locale: 'zh-TW', dateFormat: 'yyyy-MM-dd' },
            // Scrolling the page over the chart must stay possible; see onWheel
            handleScroll: { mouseWheel: false, vertTouchDrag: false },
            handleScale: { mouseWheel: false },
        });
        const priceFormat = { type: 'price' as const, precision: digits, minMove: 10 ** -digits };
        const quiet = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
        const points = (values: (number | null)[], from = 0) =>
            values.map((v, i) => (v === null ? { time: dates[from + i] as Time } : { time: dates[from + i] as Time, value: v }));
        const line = (values: (number | null)[], color: string, width: 1 | 2 = 1, style = LineStyle.Solid, from = 0) =>
            chart.addSeries(LineSeries, { color: c(color), lineWidth: width, lineStyle: style, priceFormat, ...quiet }).setData(points(values, from));

        const asCandles = data.candles && !benchSeries;
        const price = asCandles
            ? chart.addSeries(CandlestickSeries, { upColor: c(up), downColor: c(down), borderVisible: false, wickUpColor: c(up), wickDownColor: c(down), priceFormat })
            : chart.addSeries(LineSeries, { color: c(INVEST), lineWidth: 2, priceFormat });
        price.setData(bars.map(p => (asCandles
            ? { time: p.date as Time, open: p.open ?? p.close, high: p.high ?? p.close, low: p.low ?? p.close, close: p.close }
            : { time: p.date as Time, value: p.close })) as never);

        if (benchSeries) {
            // On the stock's own dates, so both lines start at the same bar
            let k = -1;
            line(dates.map(d => {
                while (k + 1 < benchSeries.length && benchSeries[k + 1].date <= d) k++;
                return k >= 0 ? benchSeries[k].close : null;
            }), SERIES[1], 2);
        } else {
            MAS.forEach((m, i) => { if (on.has(m.id)) line(data.mas[i], m.color, 1); });
            if (on.has('boll')) {
                line(data.bands.map(b => b.upper), SERIES[5], 1, LineStyle.Dotted);
                line(data.bands.map(b => b.lower), SERIES[5], 1, LineStyle.Dotted);
            }
            if (on.has('trend') && data.trend) {
                line(data.trend.line, OTHER, 2, LineStyle.Dashed, data.start);
                line(data.trend.upper, OTHER, 1, LineStyle.Dotted, data.start);
                line(data.trend.lower, OTHER, 1, LineStyle.Dotted, data.start);
            }
            if (on.has('cost') && cost > 0) price.createPriceLine({ price: cost, color: c(OTHER), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '成本' });
        }
        if (on.has('trades')) {
            createSeriesMarkers(price, data.markers.map(m => (m.type === 'BUY'
                ? { time: m.date as Time, position: 'belowBar' as const, shape: 'arrowUp' as const, color: c(BUY) }
                : { time: m.date as Time, position: 'aboveBar' as const, shape: 'arrowDown' as const, color: c(SELL) })));
        }

        let pane = 0;
        if (showVolume) {
            chart.addSeries(HistogramSeries, { priceFormat: { type: 'custom', formatter: compact, minMove: 1 }, ...quiet }, ++pane)
                .setData(bars.map((p, i) => ({ time: p.date as Time, value: p.volume ?? 0, color: alpha(p.close >= (p.open ?? bars[i - 1]?.close ?? p.close) ? up : down, '80') })));
        }
        if (showRsi) {
            const rsi = chart.addSeries(LineSeries, {
                color: c(SERIES[1]), lineWidth: 1, priceFormat: { type: 'price', precision: 0, minMove: 1 }, ...quiet,
                autoscaleInfoProvider: () => ({ priceRange: { minValue: 10, maxValue: 90 } }),
            }, ++pane);
            rsi.setData(points(data.rsi));
            for (const level of [70, 30]) rsi.createPriceLine({ price: level, color: c(OTHER), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
        }
        if (showEps) {
            chart.addSeries(HistogramSeries, { color: c(SERIES[4]), priceFormat: { type: 'price', precision: 2, minMove: 0.01 }, ...quiet }, ++pane)
                .setData(dates.map(d => (data.eps.has(d) ? { time: d as Time, value: data.eps.get(d)! } : { time: d as Time })));
        }
        chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? (tall ? 520 : 330) : PANE_HEIGHT));

        const scale = chart.timeScale();
        const key = `${holding.market}:${holding.ticker}|${interval}|${range.value}|${bars.length}`;
        scale.setVisibleLogicalRange(view.current?.key === key ? view.current.range : { from: data.start - 0.5, to: bars.length + 1 });
        const onRange = (r: LogicalRange | null) => { if (r) view.current = { key, range: r }; };
        scale.subscribeVisibleLogicalRangeChange(onRange);
        chart.subscribeCrosshairMove(e => setHover(e.logical !== undefined && e.point && e.logical >= 0 && e.logical < bars.length ? e.logical : null));

        // Sideways wheel moves through time; pinch and ⌘/Ctrl + wheel zoom around the pointer
        const onWheel = (e: WheelEvent) => {
            const r = scale.getVisibleLogicalRange();
            if (!r) return;
            const span = r.to - r.from;
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const next = Math.min(bars.length * 1.2, Math.max(12, span * Math.exp(e.deltaY * 0.01)));
                const at = Math.min(1, Math.max(0, (e.clientX - el.getBoundingClientRect().left) / scale.width()));
                const from = r.from + (span - next) * at;
                scale.setVisibleLogicalRange({ from, to: from + next });
            } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2) {
                e.preventDefault();
                const by = e.deltaX / scale.width() * span;
                if (r.from + by > -span / 2 && r.to + by < bars.length + span / 2) scale.setVisibleLogicalRange({ from: r.from + by, to: r.to + by });
            }
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => { el.removeEventListener('wheel', onWheel); chart.remove(); setHover(null); };
    }, [data, on, benchSeries, colorMode, themeClass, tall, digits, cost, showVolume, showRsi, showEps, holding.market, holding.ticker, interval, range.value]);

    if (data.bars.length < 2) return <div className="h-48 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400">歷史股價不足，無法繪圖</div>;

    const fmt = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const at = hover ?? data.bars.length - 1;
    const bar = data.bars[at] ?? data.bars[data.bars.length - 1];
    const prev = data.closes[at - 1];
    const change = last / data.closes[data.start] - 1;
    const dayMarkers = data.markers.filter(m => m.date === bar.date);
    const lastBench = benchSeries?.[benchSeries.length - 1].close;
    const firstBench = benchSeries?.filter(p => p.date <= data.dates[data.start]).at(-1)?.close ?? benchSeries?.[0].close;

    return (
        <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
                <Segmented label="K 線週期" value={interval} onChange={setBarInterval} options={INTERVALS} />
                <Segmented label="期間" value={range.value} onChange={id => { view.current = null; setRangeId(id); }} options={RANGES} />
                <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    {data.dates[data.start]} 起 <b className={`font-semibold ${getColorClass(change, colorMode)}`}>{change >= 0 ? '+' : ''}{formatPercent(change * 100)}</b>
                    {lastBench && firstBench && <>・{benchmarkLabel(benchSymbol)} {lastBench >= firstBench ? '+' : ''}{formatPercent((lastBench / firstBench - 1) * 100)}</>}
                    {on.has('trend') && !benchSeries && data.trend && interval === 'day' && <>・趨勢年化 {data.trend.annualized >= 0 ? '+' : ''}{formatPercent(data.trend.annualized * 100)}</>}
                </span>
                <button onClick={() => setTall(t => !t)} aria-pressed={tall} title={tall ? '縮小' : '放大'} aria-label={tall ? '縮小圖表' : '放大圖表'} className="ml-auto p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700">
                    {tall ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="顯示項目">
                {OVERLAYS.map(o => (
                    <button key={o.id} onClick={() => toggle(o.id)} aria-pressed={on.has(o.id)} title={o.hint}
                        className={`flex items-center gap-1.5 px-2 h-6 rounded-md text-xs border transition-colors ${on.has(o.id)
                            ? 'border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white'
                            : 'border-transparent text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
                        <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: o.color, opacity: on.has(o.id) ? 1 : 0.4 }} />{o.label}
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-gray-500 dark:text-gray-400 min-h-4">
                <span className="text-gray-800 dark:text-gray-100 font-medium">{bar.date}</span>
                {data.candles && bar.open !== undefined && <span className="inline-flex gap-3"><span>開 {fmt(bar.open)}</span><span>高 {fmt(bar.high!)}</span><span>低 {fmt(bar.low!)}</span></span>}
                <span>收 <b className="font-semibold text-gray-800 dark:text-gray-100">{fmt(bar.close)}</b>{prev > 0 && <span className={getColorClass(bar.close - prev, colorMode)}> {bar.close >= prev ? '+' : ''}{formatPercent((bar.close / prev - 1) * 100)}</span>}</span>
                {bar.volume ? <span>量 {compact(bar.volume)}</span> : null}
                {!benchSeries && MAS.map((m, i) => on.has(m.id) && data.mas[i][at] != null && (
                    <span key={m.id} className="inline-flex items-center gap-1"><span className="w-2.5 h-0.5" style={{ backgroundColor: m.color }} />{m.label} {fmt(data.mas[i][at]!)}</span>
                ))}
                {showRsi && data.rsi[at] != null && <span>RSI {data.rsi[at]!.toFixed(0)}</span>}
                {dayMarkers.map(m => <span key={m.type} className="font-medium text-gray-800 dark:text-gray-100">{m.type === 'BUY' ? '買入' : '賣出'} {amounts.qty(m.quantity)} 股 @ {fmt(m.price)}</span>)}
            </div>

            <div ref={box} role="img" aria-label={`${holding.ticker} 股價走勢圖，${data.dates[data.start]} 起 ${formatPercent(change * 100)}，最新收盤 ${fmt(last)}`} style={{ height }} />

            <div className="text-xs text-gray-500 dark:text-gray-400">
                原幣、已還原分割。{!data.candles && '此來源只有收盤價，以折線表示。'}
                {comparing && !benchSeries && '大盤資料讀取中。'}{benchSeries && '對比大盤時以漲跌幅表示，先不畫均線與成本。'}
                {on.has('trades') && data.markers.length > 0 && <><span style={{ color: BUY }}>▲</span> 買入、<span style={{ color: SELL }}>▼</span> 賣出。</>}
                {on.has('eps') && !showEps && '沒有季度 EPS 資料。'}
                拖曳可移動，雙指縮放或 ⌘/Ctrl + 滾輪可縮放。圖表使用 <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="underline">TradingView</a> Lightweight Charts。
            </div>
        </div>
    );
};
