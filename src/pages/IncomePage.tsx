import { useMemo, useState } from 'react';
import { CalendarDays, Landmark, Percent, TrendingUp } from 'lucide-react';
import { usePortfolioStore } from '../store/usePortfolioStore.ts';
import { buildIncomeSummary } from '../lib/finance.ts';
import { formatEur, formatPct, formatShortDate } from '../lib/format.ts';
import { IncomeBarChart } from '../components/charts/IncomeBarChart.tsx';
import type { IncomeEvent } from '../types/portfolio.ts';

type IncomeFilter = 'all' | 'dividend' | 'interest';

export function IncomePage() {
  const holdings = usePortfolioStore((s) => s.holdings);
  const quotes = usePortfolioStore((s) => s.quotes);
  const fxRates = usePortfolioStore((s) => s.fxRates);
  const settings = usePortfolioStore((s) => s.settings);
  const updateSettings = usePortfolioStore((s) => s.updateSettings);

  const [filter, setFilter] = useState<IncomeFilter>('all');
  const mode = settings.incomeDisplayMode;
  const hideAmounts = Boolean(settings.hideAmounts);
  const maskEur = (val: number) => (hideAmounts ? '•••• €' : formatEur(val));

  const summary = useMemo(
    () => buildIncomeSummary(holdings, quotes, fxRates, settings.irpfPct, filter),
    [holdings, quotes, fxRates, settings.irpfPct, filter],
  );

  const annual = mode === 'net' ? summary.annualTotalNet : summary.annualTotalGross;
  const monthly = mode === 'net' ? summary.monthlyAvgNet : summary.monthlyAvgGross;
  const daily = mode === 'net' ? summary.dailyAvgNet : summary.dailyAvgGross;
  const yieldPct = mode === 'net' ? summary.portfolioYieldNetPct : summary.portfolioYieldGrossPct;
  const yocPct = mode === 'net' ? summary.portfolioYocNetPct : summary.portfolioYocGrossPct;

  const divAnnual = mode === 'net' ? summary.annualDividendsNet : summary.annualDividendsGross;
  const intAnnual = mode === 'net' ? summary.annualInterestNet : summary.annualInterestGross;

  const groupedUpcoming = useMemo(() => {
    const groups = new Map<string, IncomeEvent[]>();
    for (const ev of summary.upcomingEvents.slice(0, 40)) {
      const monthKey = ev.date.slice(0, 7);
      const list = groups.get(monthKey) ?? [];
      list.push(ev);
      groups.set(monthKey, list);
    }
    return Array.from(groups.entries());
  }, [summary.upcomingEvents]);

  const formatMonthHeading = (monthKey: string) => {
    const [y, m] = monthKey.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('es-ES', {
      month: 'long',
      year: 'numeric',
    });
  };

  return (
    <div className="space-y-4">
      {/* Controls: Net/Gross + Source filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => updateSettings({ incomeDisplayMode: 'net' })}
            className={`rounded-lg px-3 py-1.5 transition ${
              mode === 'net'
                ? 'bg-emerald-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            Neto
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ incomeDisplayMode: 'gross' })}
            className={`rounded-lg px-3 py-1.5 transition ${
              mode === 'gross'
                ? 'bg-emerald-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            Bruto
          </button>
        </div>

        <div className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1 text-xs font-semibold">
          {([
            ['all', 'Todo'],
            ['dividend', 'Dividendos'],
            ['interest', 'Intereses'],
          ] as Array<[IncomeFilter, string]>).map(([f, label]) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-lg px-2.5 py-1.5 transition ${
                filter === f
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Hero Card */}
      <section className="surface-card rounded-3xl p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Ingresos pasivos anuales ({mode === 'net' ? 'Neto' : 'Bruto'})
            </p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums text-emerald-500 dark:text-emerald-400">
              {maskEur(annual)}
            </p>
          </div>
          <span className="rounded-xl bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
            IRPF {settings.irpfPct}%
          </span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          <div className="surface-elevated rounded-2xl p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Mensual</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums">{maskEur(monthly)}</p>
          </div>
          <div className="surface-elevated rounded-2xl p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Diario</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums">{maskEur(daily)}</p>
          </div>
          <div className="surface-elevated rounded-2xl p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Yield / YoC</p>
            <p className="mt-0.5 text-xs font-bold tabular-nums">
              {formatPct(yieldPct)} / {formatPct(yocPct)}
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
              Dividendos
            </span>
            <span className="font-bold tabular-nums text-emerald-500 dark:text-emerald-400">
              {maskEur(divAnnual)}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-indigo-500/20 bg-indigo-500/5 px-3 py-2">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Landmark className="h-3.5 w-3.5 text-indigo-400" />
              Intereses
            </span>
            <span className="font-bold tabular-nums text-indigo-500 dark:text-indigo-400">
              {maskEur(intAnnual)}
            </span>
          </div>
        </div>
      </section>

      {/* Monthly bar chart */}
      <IncomeBarChart data={summary.monthly} mode={mode} filter={filter} hideAmounts={hideAmounts} />

      {/* Upcoming events timeline */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-[var(--text-muted)]" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Próximos eventos
          </h2>
        </div>

        {groupedUpcoming.length === 0 ? (
          <div className="surface-card rounded-2xl p-6 text-center text-xs text-[var(--text-muted)]">
            No hay dividendos ni intereses proyectados con el filtro actual. Añade acciones con dividendo o una cuenta remunerada.
          </div>
        ) : (
          groupedUpcoming.map(([monthKey, events]) => (
            <div key={monthKey} className="space-y-2">
              <h3 className="px-1 text-xs font-bold capitalize text-[var(--text-secondary)]">
                {formatMonthHeading(monthKey)}
              </h3>
              <div className="space-y-1.5">
                {events.map((ev) => {
                  const amount = mode === 'net' ? ev.netEur : ev.grossEur;
                  const isEx = ev.eventKind === 'ex_dividend';
                  const isInt = ev.type === 'interest';
                  return (
                    <div
                      key={ev.id}
                      className="surface-card flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl bg-[var(--bg-elevated)] text-center leading-none">
                          <span className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                            {formatShortDate(ev.date).split(' ')[1]}
                          </span>
                          <span className="mt-0.5 text-sm font-bold tabular-nums">
                            {ev.date.slice(8, 10)}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{ev.holdingName}</p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                isInt
                                  ? 'bg-indigo-500/15 text-indigo-500 dark:text-indigo-400'
                                  : isEx
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {isInt ? (
                                <Percent className="h-2.5 w-2.5" />
                              ) : null}
                              {isInt ? 'Liquidación' : isEx ? 'Ex-dividendo' : 'Pago div.'}
                            </span>
                            {!hideAmounts && mode === 'net' && (ev.withholdingEur > 0 || ev.irpfEur > 0) && !isEx && (
                              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                Bruto {formatEur(ev.grossEur)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className={`text-sm font-bold ${isEx ? 'text-amber-500 dark:text-amber-400' : isInt ? 'text-indigo-500 dark:text-indigo-400' : 'text-emerald-500 dark:text-emerald-400'}`}>
                          {hideAmounts ? '•••• €' : isEx ? formatEur(amount) : `+${formatEur(amount)}`}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
