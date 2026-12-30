import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FxRates, Holding, PortfolioSnapshot, QuoteData, TimeRange } from '../../types/portfolio.ts';
import { fetchAssetHistory } from '../../lib/marketClient.ts';
import { convertToEur, physicalMetalToPureTroyOz } from '../../lib/finance.ts';
import { formatEur, formatEurCompact, formatPct } from '../../lib/format.ts';

interface PortfolioHistoryChartProps {
  holdings: Holding[];
  quotes: Record<string, QuoteData>;
  fxRates: FxRates;
  snapshots: PortfolioSnapshot[];
  currentTotalEur: number;
  range: TimeRange;
  onRangeChange: (range: TimeRange) => void;
  hideAmounts?: boolean;
}

const RANGES: TimeRange[] = ['1D', '1S', '1M', '1A', 'Todo'];

interface SeriesPoint {
  ts: number;
  label: string;
  value: number;
}

function formatAxisLabel(tsSec: number, range: TimeRange): string {
  const d = new Date(tsSec * 1000);
  if (range === '1D') {
    return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  }
  if (range === '1S') {
    return d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });
  }
  if (range === 'Todo') {
    return d.toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });
  }
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
}

export const PortfolioHistoryChart = memo(function PortfolioHistoryChart({
  holdings,
  quotes,
  fxRates,
  snapshots,
  currentTotalEur,
  range,
  onRangeChange,
  hideAmounts = false,
}: PortfolioHistoryChartProps) {
  const [fetchedSeries, setFetchedSeries] = useState<SeriesPoint[]>([]);
  const [loading, setLoading] = useState(false);

  const latestRef = useRef({ holdings, quotes, fxRates, snapshots, currentTotalEur });
  latestRef.current = { holdings, quotes, fxRates, snapshots, currentTotalEur };

  const holdingsKey = useMemo(
    () => holdings.map((h) => `${h.id}:${h.symbol}:${h.quantity}`).join('|'),
    [holdings],
  );

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const {
        holdings: currentHoldings,
        quotes: currentQuotes,
        fxRates: currentFx,
        snapshots: currentSnapshots,
        currentTotalEur: liveTotal,
      } = latestRef.current;

      if (currentHoldings.length === 0) {
        setFetchedSeries([]);
        return;
      }

      const cashEur = currentHoldings
        .filter((h) => h.category === 'cash')
        .reduce((acc, h) => acc + convertToEur(h.quantity, h.currency || 'EUR', currentFx), 0);

      const marketHoldings = currentHoldings.filter((h) => h.category !== 'cash' && !h.useManualPrice);
      const manualEur = currentHoldings
        .filter((h) => h.category !== 'cash' && h.useManualPrice)
        .reduce((acc, h) => acc + convertToEur((h.manualPrice ?? h.avgBuyPrice) * h.quantity, h.currency, currentFx), 0);

      if (marketHoldings.length === 0) {
        const nowSec = Math.floor(Date.now() / 1000);
        const pts: SeriesPoint[] = currentSnapshots.length >= 2
          ? currentSnapshots.map((s) => ({
              ts: Math.floor(new Date(`${s.date}T12:00:00Z`).getTime() / 1000),
              label: s.date.slice(5),
              value: s.totalValueEur,
            }))
          : [
              { ts: nowSec - 86400, label: 'Ayer', value: cashEur + manualEur },
              { ts: nowSec, label: 'Hoy', value: liveTotal },
            ];
        if (!cancelled) setFetchedSeries(pts);
        return;
      }

      setLoading(true);
      try {
        const sample = marketHoldings.slice(0, 8);
        const results = await Promise.allSettled(
          sample.map(async (h) => {
            const q = currentQuotes[h.id];
            const sym = q?.resolvedSymbol || h.symbol;
            const hist = await fetchAssetHistory(sym, h.category, range, h.metalCode);
            return { holding: h, hist };
          }),
        );

        const bucketMs = range === '1D' ? 5 * 60 : range === '1S' ? 1800 : range === 'Todo' ? 7 * 86400 : 86400;
        const holdingCurves: Array<{ holding: Holding; map: Map<number, number>; lastValue: number }> = [];
        const allBuckets = new Set<number>();

        for (const r of results) {
          if (r.status !== 'fulfilled') continue;
          const { holding, hist } = r.value;
          if (hist.timestamps.length === 0) continue;

          const map = new Map<number, number>();
          const isPhysicalMetal = holding.category === 'metal' && (holding.metalType ?? 'physical') === 'physical';
          const multiplier = isPhysicalMetal
            ? physicalMetalToPureTroyOz(holding.quantity, holding.unit ?? 'grams', holding.purity ?? 999.9)
            : holding.quantity;

          for (let i = 0; i < hist.timestamps.length; i += 1) {
            const bucket = Math.floor(hist.timestamps[i] / bucketMs) * bucketMs;
            const valEur = convertToEur(hist.values[i], hist.currency, currentFx) * multiplier;
            if (Number.isFinite(valEur) && valEur > 0) {
              map.set(bucket, valEur);
              allBuckets.add(bucket);
            }
          }

          if (map.size > 0) {
            const firstKey = Math.min(...map.keys());
            holdingCurves.push({
              holding,
              map,
              lastValue: map.get(firstKey) ?? 0,
            });
          }
        }

        const sortedBuckets = Array.from(allBuckets).sort((a, b) => a - b);
        if (sortedBuckets.length < 2) {
          const nowSec = Math.floor(Date.now() / 1000);
          if (!cancelled) {
            setFetchedSeries([
              { ts: nowSec - 86400, label: formatAxisLabel(nowSec - 86400, range), value: liveTotal },
              { ts: nowSec, label: formatAxisLabel(nowSec, range), value: liveTotal },
            ]);
          }
          return;
        }

        const coveredIds = new Set(holdingCurves.map((c) => c.holding.id));
        const missingEur = currentHoldings
          .filter((h) => h.category !== 'cash' && !h.useManualPrice && !coveredIds.has(h.id))
          .reduce((acc, h) => {
            const q = currentQuotes[h.id];
            const px = q?.price ? convertToEur(q.price, q.currency, currentFx) : convertToEur(h.avgBuyPrice, h.currency, currentFx);
            return acc + px * h.quantity;
          }, 0);

        const baseOffset = cashEur + manualEur + missingEur;
        const points: SeriesPoint[] = sortedBuckets.map((b) => {
          let sum = baseOffset;
          for (const curve of holdingCurves) {
            const found = curve.map.get(b);
            if (found !== undefined) curve.lastValue = found;
            sum += curve.lastValue;
          }
          return {
            ts: b,
            label: formatAxisLabel(b, range),
            value: Number.isFinite(sum) ? sum : baseOffset,
          };
        });

        const maxPts = 64;
        const step = Math.max(1, Math.ceil(points.length / maxPts));
        const thinned = points.filter((_, idx) => idx % step === 0 || idx === points.length - 1);

        if (!cancelled) setFetchedSeries(thinned);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [holdingsKey, range]);

  const series = useMemo(() => {
    if (fetchedSeries.length === 0) return [];
    if (currentTotalEur <= 0) return fetchedSeries;
    return fetchedSeries.map((pt, idx) =>
      idx === fetchedSeries.length - 1 ? { ...pt, value: currentTotalEur } : pt,
    );
  }, [fetchedSeries, currentTotalEur]);

  const { deltaEur, deltaPct, isPositive, yDomain } = useMemo(() => {
    if (series.length < 2) {
      return {
        deltaEur: 0,
        deltaPct: 0,
        isPositive: true,
        yDomain: [0, 100] as [number, number],
      };
    }
    const first = series[0].value;
    const last = series[series.length - 1].value;
    const d = last - first;
    const p = first > 0 ? (d / first) * 100 : 0;

    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const pt of series) {
      if (pt.value < minVal) minVal = pt.value;
      if (pt.value > maxVal) maxVal = pt.value;
    }
    const spread = maxVal - minVal;
    const pad = spread > 0 ? spread * 0.14 : Math.max(10, Math.abs(maxVal) * 0.02);

    return {
      deltaEur: d,
      deltaPct: p,
      isPositive: d >= 0,
      yDomain: [Math.max(0, minVal - pad), maxVal + pad] as [number, number],
    };
  }, [series]);

  const strokeColor = isPositive ? '#10B981' : '#F43F5E';

  return (
    <div className="surface-card rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Evolución ({range})
          </p>
          <p className={`text-sm font-semibold tabular-nums ${isPositive ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
            {hideAmounts
              ? formatPct(deltaPct, true)
              : `${formatEur(deltaEur, true)} (${formatPct(deltaPct, true)})`}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-elevated)] p-1">
          {RANGES.map((r) => {
            const active = range === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => onRangeChange(r)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {r}
              </button>
            );
          })}
        </div>
      </div>

      <div className="h-[176px] w-full min-w-0">
        {series.length < 2 ? (
          <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
            {loading ? 'Cargando histórico…' : 'Añade posiciones para ver la evolución'}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={176} minWidth={200}>
            <AreaChart data={series} margin={{ top: 6, right: 6, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="portfolioGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={strokeColor} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={strokeColor} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
              />
              <YAxis
                domain={yDomain}
                tickFormatter={(v: number) => (hideAmounts ? '•••' : formatEurCompact(v))}
                tick={{ fontSize: 10, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                width={58}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as SeriesPoint;
                  return (
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs shadow-lg">
                      <p className="text-[var(--text-muted)]">{pt.label}</p>
                      <p className="font-bold tabular-nums text-[var(--text-primary)]">
                        {hideAmounts ? '•••• €' : formatEur(pt.value)}
                      </p>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={2.2}
                fill="url(#portfolioGrad)"
                isAnimationActive={false}
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
});
