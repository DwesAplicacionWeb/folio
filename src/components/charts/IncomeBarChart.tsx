import { memo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MonthlyIncomePoint } from '../../types/portfolio.ts';
import { formatEur } from '../../lib/format.ts';

interface IncomeBarChartProps {
  data: MonthlyIncomePoint[];
  mode: 'net' | 'gross';
  filter: 'all' | 'dividend' | 'interest';
  hideAmounts?: boolean;
}

export const IncomeBarChart = memo(function IncomeBarChart({
  data,
  mode,
  filter,
  hideAmounts = false,
}: IncomeBarChartProps) {
  const chartData = data.map((d) => ({
    label: d.label,
    monthKey: d.monthKey,
    dividends: mode === 'net' ? d.dividendsNet : d.dividendsGross,
    interest: mode === 'net' ? d.interestNet : d.interestGross,
    total: mode === 'net' ? d.totalNet : d.totalGross,
  }));

  const showDiv = filter === 'all' || filter === 'dividend';
  const showInt = filter === 'all' || filter === 'interest';

  return (
    <div className="surface-card rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Calendario mensual ({mode === 'net' ? 'Neto' : 'Bruto'})
          </h2>
          <p className="text-[11px] text-[var(--text-secondary)]">Próximos 12 meses estimados</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
          {showDiv && (
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-emerald-500" />
              Dividendos
            </span>
          )}
          {showInt && (
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-indigo-400" />
              Intereses
            </span>
          )}
        </div>
      </div>

      <div className="h-[208px] w-full min-w-0">
        <ResponsiveContainer width="100%" height={208} minWidth={200}>
          <BarChart data={chartData} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: '#64748b' }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              tick={{ fontSize: 10, fill: '#64748b' }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => (hideAmounts ? '••' : `${Math.round(v)}€`)}
              width={44}
            />
            <Tooltip
              cursor={{ fill: 'rgba(148,163,184,0.08)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as {
                  label: string;
                  monthKey: string;
                  dividends: number;
                  interest: number;
                  total: number;
                };
                return (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs shadow-lg">
                    <p className="mb-1 font-semibold capitalize text-[var(--text-primary)]">
                      {row.label} ({row.monthKey.slice(0, 4)})
                    </p>
                    {showDiv && (
                      <p className="flex items-center justify-between gap-4 tabular-nums text-emerald-500 dark:text-emerald-400">
                        <span>Dividendos</span>
                        <span className="font-semibold">{hideAmounts ? '•••• €' : formatEur(row.dividends)}</span>
                      </p>
                    )}
                    {showInt && (
                      <p className="flex items-center justify-between gap-4 tabular-nums text-indigo-500 dark:text-indigo-400">
                        <span>Intereses</span>
                        <span className="font-semibold">{hideAmounts ? '•••• €' : formatEur(row.interest)}</span>
                      </p>
                    )}
                    <div className="mt-1 border-t border-[var(--border-subtle)] pt-1 flex items-center justify-between gap-4 tabular-nums font-bold">
                      <span>Total</span>
                      <span>{hideAmounts ? '•••• €' : formatEur(row.total)}</span>
                    </div>
                  </div>
                );
              }}
            />
            {showDiv && (
              <Bar
                dataKey="dividends"
                stackId="income"
                fill="#10B981"
                radius={showInt ? [0, 0, 0, 0] : [6, 6, 0, 0]}
                maxBarSize={26}
              />
            )}
            {showInt && (
              <Bar
                dataKey="interest"
                stackId="income"
                fill="#818CF8"
                radius={[6, 6, 0, 0]}
                maxBarSize={26}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});
