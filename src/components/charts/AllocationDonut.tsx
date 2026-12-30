import { memo, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { AssetCategory } from '../../types/portfolio.ts';
import { CATEGORY_COLORS, CATEGORY_LABELS, formatEur, formatPct } from '../../lib/format.ts';

interface AllocationItem {
  category: AssetCategory;
  valueEur: number;
  pct: number;
}

interface AllocationDonutProps {
  items: AllocationItem[];
  onSelectCategory?: (category: AssetCategory) => void;
  hideAmounts?: boolean;
}

export const AllocationDonut = memo(function AllocationDonut({
  items,
  onSelectCategory,
  hideAmounts = false,
}: AllocationDonutProps) {
  const [scope, setScope] = useState<'all' | 'investments'>('all');

  const displayItems = useMemo(() => {
    if (scope === 'all') return items;
    const inv = items.filter((i) => i.category !== 'cash');
    const sum = inv.reduce((acc, i) => acc + i.valueEur, 0);
    return inv.map((i) => ({
      ...i,
      pct: sum > 0 ? (i.valueEur / sum) * 100 : 0,
    }));
  }, [items, scope]);

  const hasCash = items.some((i) => i.category === 'cash');
  if (items.length === 0) return null;

  return (
    <div className="surface-card rounded-2xl p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Distribución
        </h2>
        {hasCash && (
          <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-elevated)] p-0.5 text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-md px-2 py-1 transition ${
                scope === 'all'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              Todo
            </button>
            <button
              type="button"
              onClick={() => setScope('investments')}
              className={`rounded-md px-2 py-1 transition ${
                scope === 'investments'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              Inversiones
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <div className="h-36 w-36 shrink-0">
          <ResponsiveContainer width="100%" height={144}>
            <PieChart>
              <Pie
                data={displayItems}
                dataKey="valueEur"
                nameKey="category"
                cx="50%"
                cy="50%"
                innerRadius={42}
                outerRadius={64}
                paddingAngle={2.5}
                strokeWidth={0}
              >
                {displayItems.map((item) => (
                  <Cell key={item.category} fill={CATEGORY_COLORS[item.category] ?? '#64748b'} />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0].payload as AllocationItem;
                  return (
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs shadow-lg">
                      <p className="font-semibold">{CATEGORY_LABELS[item.category]}</p>
                      <p className="tabular-nums text-[var(--text-secondary)]">
                        {hideAmounts ? formatPct(item.pct) : `${formatEur(item.valueEur)} · ${formatPct(item.pct)}`}
                      </p>
                    </div>
                  );
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="w-full flex-1 space-y-2">
          {displayItems.map((item) => (
            <button
              key={item.category}
              type="button"
              onClick={() => onSelectCategory?.(item.category)}
              className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left transition hover:bg-[var(--bg-elevated)]"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: CATEGORY_COLORS[item.category] ?? '#64748b' }}
                />
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  {CATEGORY_LABELS[item.category]}
                </span>
              </div>
              <div className="text-right tabular-nums">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {formatPct(item.pct)}
                </span>
                {!hideAmounts && (
                  <span className="ml-2 text-[11px] text-[var(--text-muted)]">
                    {formatEur(item.valueEur)}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});
