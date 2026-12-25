import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ChartMarker, MeshHistoryPoint } from '../shared/types.ts';
import { formatUtcTime } from '../lib/format.ts';

interface MetricsChartsProps {
  history: MeshHistoryPoint[];
  markers: ChartMarker[];
}

const MARKER_COLORS: Record<ChartMarker['kind'], string> = {
  inject: '#F43F5E',
  deploy: '#22D3EE',
  resolved: '#10B981',
  rollback: '#F59E0B',
};

export function MetricsCharts({ history, markers }: MetricsChartsProps) {
  const data = useMemo(
    () =>
      history.slice(-60).map((p) => ({
        ...p,
        time: formatUtcTime(p.ts),
      })),
    [history],
  );

  const visibleMarkers = useMemo(() => {
    const minTick = data[0]?.tick ?? 0;
    const maxTick = data[data.length - 1]?.tick ?? 0;
    const timeByTick = new Map(data.map((d) => [d.tick, d.time]));
    return markers
      .filter((m) => m.tick >= minTick && m.tick <= maxTick)
      .map((m) => ({
        ...m,
        time: timeByTick.get(m.tick) ?? formatUtcTime(m.ts),
      }));
  }, [data, markers]);

  const charts = [
    {
      key: 'p99',
      title: 'p99 latency',
      unit: 'ms',
      color: '#22D3EE',
      latest: `${Math.round(data[data.length - 1]?.p99 ?? 0)}ms`,
    },
    {
      key: 'rps',
      title: 'Throughput',
      unit: 'rps',
      color: '#8B5CF6',
      latest: `${Math.round(data[data.length - 1]?.rps ?? 0).toLocaleString()}`,
    },
    {
      key: 'errorRate',
      title: 'Error rate',
      unit: '%',
      color: '#F43F5E',
      latest: `${(data[data.length - 1]?.errorRate ?? 0).toFixed(2)}%`,
    },
  ] as const;

  return (
    <div className="grid h-full grid-cols-1 md:grid-cols-3 gap-2.5 rounded-xl border border-white/[0.07] bg-[#0E1016] p-3">
      {charts.map((c) => (
        <div key={c.key} className="flex flex-col min-w-0">
          <div className="flex items-baseline justify-between mb-1 px-1 shrink-0">
            <span className="text-[11px] font-medium text-slate-400">{c.title}</span>
            <span className="font-mono text-[12px] font-semibold text-slate-100 tabular-nums">
              {c.latest}
            </span>
          </div>
          <div className="flex-1 min-h-[115px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id={`grad-${c.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c.color} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={c.color} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fill: '#64748B', fontSize: 9 }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={28}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 9 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0D13',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  labelStyle={{ color: '#94A3B8' }}
                />
                {visibleMarkers.map((m, idx) => (
                  <ReferenceLine
                    key={`${m.kind}-${m.tick}-${idx}`}
                    x={m.time}
                    stroke={MARKER_COLORS[m.kind]}
                    strokeDasharray="3 3"
                    strokeOpacity={0.85}
                  />
                ))}
                <Area
                  type="monotone"
                  dataKey={c.key}
                  stroke={c.color}
                  strokeWidth={1.7}
                  fill={`url(#grad-${c.key})`}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      ))}
    </div>
  );
}
