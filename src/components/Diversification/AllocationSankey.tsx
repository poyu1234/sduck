import React, { useMemo } from 'react';
import { Sankey, Tooltip, ResponsiveContainer } from 'recharts';
import type { Holding, StockAnalysis } from '../../types';
import { buildAllocationSankey, type SankeyNode } from '../../utils/allocationSankey';
import { formatPercent } from '../../utils/format';
import { usePrivacy } from '../../hooks/usePrivacy';
import { useChartTheme, useTheme } from '../../hooks/useTheme';

interface NodeProps {
    x: number; y: number; width: number; height: number; index: number;
    payload: SankeyNode & { depth: number; value: number };
}
interface LinkProps {
    sourceX: number; targetX: number; sourceY: number; targetY: number;
    sourceControlX: number; targetControlX: number; linkWidth: number; index: number;
    payload: { source: SankeyNode; target: SankeyNode; value: number };
}

/** Portfolio → sector → industry → holding (TWD), ETFs looked through. */
export const AllocationSankey: React.FC<{
    holdings: Holding[];
    analysis: Record<string, StockAnalysis>;
    bondTickers: ReadonlySet<string>;
    cashByCurrencyTWD: { currency: string; valueTWD: number }[];
}> = ({ holdings, analysis, bondTickers, cashByCurrencyTWD }) => {
    const amounts = usePrivacy();
    const chart = useChartTheme();
    const { darkMode } = useTheme();
    const data = useMemo(
        () => buildAllocationSankey({ holdings, analysis, bondTickers, cash: cashByCurrencyTWD }),
        [holdings, analysis, bondTickers, cashByCurrencyTWD],
    );
    if (!data) return <div className="h-[200px] flex items-center justify-center text-gray-500 dark:text-gray-400">尚無持股資料</div>;

    const total = data.total;
    const leafCount = data.nodes.filter(n => n.kind === 'holding' || (n.kind === 'industry' && n.category === 'cash')).length;
    const height = Math.max(320, leafCount * 30);
    const textFill = 'currentColor';
    const subFill = 'var(--viz-axis)';

    const renderNode = ({ x, y, width, height: h, payload }: NodeProps) => {
        const left = payload.depth === 0;
        const right = payload.kind === 'holding' || (payload.kind === 'industry' && payload.category === 'cash');
        const tx = right ? x - 6 : x + width + 6;
        const anchor = right ? 'end' : 'start';
        const ty = y + h / 2;
        return (
            <g>
                <rect x={x} y={y} width={width} height={Math.max(h, 1)} fill={payload.color} rx={2} />
                {(h >= 9 || left) && (
                    <text x={left ? x + width + 6 : tx} y={ty} textAnchor={left ? 'start' : anchor} dominantBaseline="middle" fontSize={11}>
                        <tspan fill={textFill} fontWeight={600}>{payload.name}</tspan>
                        <tspan fill={subFill} dx={4}>{formatPercent((payload.value / total) * 100)}</tspan>
                    </text>
                )}
            </g>
        );
    };

    const renderLink = ({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload }: LinkProps) => (
        <path
            d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
            fill="none"
            stroke={payload.target.color}
            strokeOpacity={darkMode ? 0.35 : 0.28}
            strokeWidth={Math.max(linkWidth, 1)}
        />
    );

    return (
        <div className="overflow-x-auto -mx-2 px-2">
            <div className="min-w-[640px]" style={{ height }}>
                <ResponsiveContainer width="100%" height="100%">
                    <Sankey
                        data={data}
                        nodeWidth={8}
                        nodePadding={10}
                        iterations={64}
                        margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
                        node={renderNode as never}
                        link={renderLink as never}
                    >
                        <Tooltip
                            contentStyle={chart.tooltipStyle}
                            formatter={(value, name) => {
                                const v = Number(value);
                                // A node's own name; recharts names a flow "source - target"
                                const label = String(name ?? '').replace(' - ', ' → ');
                                return [amounts.hidden ? formatPercent((v / total) * 100) : `${amounts.money(v, 'TWD')}（${formatPercent((v / total) * 100)}）`, label];
                            }}
                        />
                    </Sankey>
                </ResponsiveContainer>
            </div>
        </div>
    );
};
