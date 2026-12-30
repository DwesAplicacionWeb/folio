import { lazy, Suspense, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Coins,
  Gem,
  Landmark,
  LineChart,
  PieChart,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { AssetCategory, Holding, HoldingValuation, TimeRange } from '../types/portfolio.ts';
import { usePortfolioStore } from '../store/usePortfolioStore.ts';
import { computeAllocationByCategory, valuateHolding } from '../lib/finance.ts';
import {
  CATEGORY_COLORS,
  CATEGORY_SHORT_LABELS,
  formatEur,
  formatPct,
  formatQuantity,
} from '../lib/format.ts';
import { PortfolioHistoryChart } from '../components/charts/PortfolioHistoryChart.tsx';
import { AllocationDonut } from '../components/charts/AllocationDonut.tsx';
import { StatusBadge } from '../components/ui/StatusBadge.tsx';

const HoldingDetailModal = lazy(() =>
  import('../components/portfolio/HoldingDetailModal.tsx').then((m) => ({ default: m.HoldingDetailModal })),
);

type SortKey = 'value' | 'pnlPct' | 'dailyPct' | 'name';
type FilterKey = AssetCategory | 'all' | 'investments';

const CATEGORY_ICONS: Record<AssetCategory, typeof LineChart> = {
  stock_etf: LineChart,
  fund: PieChart,
  crypto: Coins,
  metal: Gem,
  cash: Landmark,
};

interface PortfolioPageProps {
  onGoToAdd: () => void;
}

export function PortfolioPage({ onGoToAdd }: PortfolioPageProps) {
  const holdings = usePortfolioStore((s) => s.holdings);
  const quotes = usePortfolioStore((s) => s.quotes);
  const fxRates = usePortfolioStore((s) => s.fxRates);
  const snapshots = usePortfolioStore((s) => s.snapshots);
  const settings = usePortfolioStore((s) => s.settings);

  const [range, setRange] = useState<TimeRange>('1M');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortBy, setSortBy] = useState<SortKey>('value');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const hideAmounts = Boolean(settings.hideAmounts);
  const maskEur = (val: number, signed = false) => (hideAmounts ? '•••• €' : formatEur(val, signed));
  const maskQty = (q: number) => (hideAmounts ? '•••' : formatQuantity(q));

  const {
    rows,
    totalValueEur,
    totalDailyEur,
    investmentsValueEur,
    investmentsCostEur,
    investmentsPnlEur,
    investmentsPnlPct,
    cashValueEur,
    cashAnnualNetEur,
    allocation,
  } = useMemo(() => {
    const computed: Array<{ holding: Holding; val: HoldingValuation }> = holdings.map((h) => ({
      holding: h,
      val: valuateHolding(h, quotes[h.id], fxRates, settings.irpfPct),
    }));

    const invRows = computed.filter((r) => r.holding.category !== 'cash');
    const cRows = computed.filter((r) => r.holding.category === 'cash');

    const invValue = invRows.reduce((acc, r) => acc + r.val.valueEur, 0);
    const invCost = invRows.reduce((acc, r) => acc + r.val.costEur, 0);
    const invPnl = invValue - invCost;
    const invPnlPct = invCost > 0 ? (invPnl / invCost) * 100 : 0;

    const cValue = cRows.reduce((acc, r) => acc + r.val.valueEur, 0);
    const cNetAnnual = cRows.reduce((acc, r) => acc + r.val.interestAnnualNetEur, 0);

    const valueSum = invValue + cValue;
    const dailySum = computed.reduce((acc, r) => acc + r.val.dailyChangeEur, 0);

    const alloc = computeAllocationByCategory(
      computed.map((r) => ({ category: r.holding.category, valueEur: r.val.valueEur })),
    );

    return {
      rows: computed,
      totalValueEur: valueSum,
      totalDailyEur: dailySum,
      investmentsValueEur: invValue,
      investmentsCostEur: invCost,
      investmentsPnlEur: invPnl,
      investmentsPnlPct: invPnlPct,
      cashValueEur: cValue,
      cashAnnualNetEur: cNetAnnual,
      allocation: alloc,
    };
  }, [holdings, quotes, fxRates, settings.irpfPct]);

  const prevTotalEur = totalValueEur - totalDailyEur;
  const totalDailyPct = prevTotalEur > 0 ? (totalDailyEur / prevTotalEur) * 100 : 0;
  const invSharePct = totalValueEur > 0 ? (investmentsValueEur / totalValueEur) * 100 : 0;
  const cashSharePct = totalValueEur > 0 ? (cashValueEur / totalValueEur) * 100 : 0;

  const sortRows = (list: Array<{ holding: Holding; val: HoldingValuation }>) =>
    [...list].sort((a, b) => {
      switch (sortBy) {
        case 'pnlPct':
          return b.val.pnlPct - a.val.pnlPct;
        case 'dailyPct':
          return b.val.dailyChangePct - a.val.dailyChangePct;
        case 'name':
          return a.holding.name.localeCompare(b.holding.name, 'es');
        case 'value':
        default:
          return b.val.valueEur - a.val.valueEur;
      }
    });

  const filteredRows = useMemo(() => {
    const list =
      filter === 'all'
        ? rows
        : filter === 'investments'
          ? rows.filter((r) => r.holding.category !== 'cash')
          : rows.filter((r) => r.holding.category === filter);
    return sortRows(list);
  }, [rows, filter, sortBy]);

  const groupedInvestments = useMemo(
    () => sortRows(rows.filter((r) => r.holding.category !== 'cash')),
    [rows, sortBy],
  );
  const groupedCash = useMemo(
    () => sortRows(rows.filter((r) => r.holding.category === 'cash')),
    [rows, sortBy],
  );

  const selectedRow = selectedId ? rows.find((r) => r.holding.id === selectedId) : undefined;

  if (holdings.length === 0) {
    return (
      <div className="surface-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500">
          <Wallet className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-bold">Tu cartera está vacía</h2>
        <p className="mt-1 max-w-xs text-xs text-[var(--text-secondary)]">
          Añade acciones, ETFs, fondos por ISIN, criptomonedas, metales o cuentas remuneradas para empezar a seguir tu patrimonio.
        </p>
        <button
          type="button"
          onClick={onGoToAdd}
          className="mt-5 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-600"
        >
          Añadir primer activo
        </button>
      </div>
    );
  }

  const dailyPos = totalDailyEur >= 0;
  const invPnlPos = investmentsPnlEur >= 0;

  const renderHoldingCard = ({ holding, val }: { holding: Holding; val: HoldingValuation }) => {
    const Icon = CATEGORY_ICONS[holding.category];
    const color = CATEGORY_COLORS[holding.category] ?? '#64748b';
    const rowPos = val.pnlEur >= 0;
    const dayPos = val.dailyChangePct >= 0;
    const cashTax = holding.cashWithholdingPct ?? settings.irpfPct;
    const cashGrossRate = holding.annualRatePct ?? 0;
    const cashNetRate = cashGrossRate * (1 - cashTax / 100);

    return (
      <button
        key={holding.id}
        type="button"
        onClick={() => setSelectedId(holding.id)}
        className="surface-card flex w-full items-center justify-between gap-3 rounded-2xl p-3.5 text-left transition active:scale-[0.99] hover:border-emerald-500/40"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ backgroundColor: `${color}1f`, color }}
          >
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-sm font-semibold">{holding.name}</p>
              <StatusBadge status={val.marketStatus} compact />
            </div>
            <p className="truncate text-[11px] text-[var(--text-muted)] tabular-nums">
              {holding.category === 'cash'
                ? `${formatPct(cashGrossRate)} ${holding.rateType ?? 'TAE'} → ${formatPct(cashNetRate)} neto (${cashTax}% imp.)`
                : holding.category === 'metal' && (holding.metalType ?? 'physical') === 'physical'
                  ? `${maskQty(holding.quantity)} ${holding.unit === 'troy_oz' ? 'oz' : 'g'} · ${holding.purity ?? 999.9}‰`
                  : `${holding.symbol} · ${maskQty(holding.quantity)} uds`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-right tabular-nums">
          <div>
            <p className="text-sm font-bold">{maskEur(val.valueEur)}</p>
            {holding.category === 'cash' ? (
              <p className="text-[11px] font-medium text-indigo-400">
                {hideAmounts ? '••••/año' : `+${formatEur(val.interestAnnualNetEur)}/año neto`}
              </p>
            ) : (
              <p className={`text-[11px] font-medium ${rowPos ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                {formatPct(val.pnlPct, true)}
                <span className={`ml-1 text-[10px] ${dayPos ? 'text-emerald-500/70' : 'text-rose-500/70'}`}>
                  ({formatPct(val.dailyChangePct, true)})
                </span>
              </p>
            )}
          </div>
          <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {settings.isDemoData && (
        <div className="flex items-center gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-700 dark:text-amber-300">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>
            Datos demo con tus 4 activos reales y ejemplos de dividendos, cripto, oro y cuenta remunerada. Toca cualquiera para editarlo o vacíala en <strong>Ajustes</strong>.
          </span>
        </div>
      )}

      {/* Hero wealth card with Investments vs Cash separation */}
      <section className="surface-card relative overflow-hidden rounded-3xl p-5">
        <div className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-emerald-500/10 blur-2xl" />
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Patrimonio total (EUR)
            </p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl">
              {maskEur(totalValueEur)}
            </p>
          </div>
          <div className={`flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-bold tabular-nums ${
            dailyPos
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400'
              : 'border-rose-500/25 bg-rose-500/10 text-rose-500 dark:text-rose-400'
          }`}>
            {dailyPos ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            {hideAmounts ? (
              <span>{formatPct(totalDailyPct, true)}</span>
            ) : (
              <>
                <span>{formatEur(totalDailyEur, true)}</span>
                <span className="text-[10px] opacity-80">({formatPct(totalDailyPct, true)})</span>
              </>
            )}
          </div>
        </div>

        {/* Distinct split: Cash FIRST, Investments SECOND */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setFilter((prev) => (prev === 'cash' ? 'all' : 'cash'))}
            className="surface-elevated rounded-2xl px-3 py-2.5 text-left transition hover:border-emerald-500/40"
          >
            <div className="flex items-center justify-between gap-1">
              <p className="flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                <Landmark className="h-3 w-3 text-emerald-400" />
                Efectivo
              </p>
              <span className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                {formatPct(cashSharePct)}
              </span>
            </div>
            <p className="mt-1 text-base font-bold tabular-nums">{maskEur(cashValueEur)}</p>
            <p className="text-[11px] font-semibold tabular-nums text-indigo-400">
              {hideAmounts ? '••••/año neto' : `+${formatEur(cashAnnualNetEur)}/año neto`}
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">
              Liquidez y remuneradas
            </p>
          </button>

          <button
            type="button"
            onClick={() => setFilter((prev) => (prev === 'investments' ? 'all' : 'investments'))}
            className="surface-elevated rounded-2xl px-3 py-2.5 text-left transition hover:border-sky-500/40"
          >
            <div className="flex items-center justify-between gap-1">
              <p className="flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                <TrendingUp className="h-3 w-3 text-sky-400" />
                Inversiones
              </p>
              <span className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                {formatPct(invSharePct)}
              </span>
            </div>
            <p className="mt-1 text-base font-bold tabular-nums">{maskEur(investmentsValueEur)}</p>
            <p className={`text-[11px] font-semibold tabular-nums ${invPnlPos ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
              {hideAmounts
                ? formatPct(investmentsPnlPct, true)
                : `${formatEur(investmentsPnlEur, true)} (${formatPct(investmentsPnlPct, true)})`}
            </p>
            <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
              Invertido: {maskEur(investmentsCostEur)}
            </p>
          </button>
        </div>
      </section>

      {/* Evolution chart */}
      <PortfolioHistoryChart
        holdings={holdings}
        quotes={quotes}
        fxRates={fxRates}
        snapshots={snapshots}
        currentTotalEur={totalValueEur}
        range={range}
        onRangeChange={setRange}
        hideAmounts={hideAmounts}
      />

      {/* Allocation donut with Todo / Inversiones toggle */}
      <AllocationDonut
        items={allocation}
        onSelectCategory={(cat) => setFilter((prev) => (prev === cat ? 'all' : cat))}
        hideAmounts={hideAmounts}
      />

      {/* Positions list */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Posiciones ({filteredRows.length})
          </h2>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] outline-none"
            aria-label="Ordenar posiciones"
          >
            <option value="value">Por valor (€)</option>
            <option value="pnlPct">Por rentabilidad (%)</option>
            <option value="dailyPct">Por cambio hoy (%)</option>
            <option value="name">Por nombre (A-Z)</option>
          </select>
        </div>

        {/* Filter pills */}
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
          {([
            ['all', 'Todos'],
            ['cash', CATEGORY_SHORT_LABELS.cash],
            ['investments', 'Inversiones'],
            ['stock_etf', CATEGORY_SHORT_LABELS.stock_etf],
            ['fund', CATEGORY_SHORT_LABELS.fund],
            ['crypto', CATEGORY_SHORT_LABELS.crypto],
            ['metal', CATEGORY_SHORT_LABELS.metal],
          ] as Array<[FilterKey, string]>).map(([cat, label]) => {
            const active = filter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                  active
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Grouped view when showing 'all': Cash FIRST, Investments SECOND */}
        {filter === 'all' ? (
          <div className="space-y-4">
            {groupedCash.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                    <Landmark className="h-3.5 w-3.5 text-emerald-400" />
                    Efectivo y cuentas remuneradas ({groupedCash.length})
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                    {maskEur(cashValueEur)}
                  </span>
                </div>
                <div className="space-y-2">{groupedCash.map(renderHoldingCard)}</div>
              </div>
            )}

            {groupedInvestments.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-secondary)]">
                    <TrendingUp className="h-3.5 w-3.5 text-sky-400" />
                    Inversiones ({groupedInvestments.length})
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                    {maskEur(investmentsValueEur)}{' '}
                    <span className={invPnlPos ? 'text-emerald-400' : 'text-rose-400'}>
                      ({formatPct(investmentsPnlPct, true)})
                    </span>
                  </span>
                </div>
                <div className="space-y-2">{groupedInvestments.map(renderHoldingCard)}</div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">{filteredRows.map(renderHoldingCard)}</div>
        )}
      </section>

      {selectedRow && (
        <Suspense fallback={null}>
          <HoldingDetailModal
            holding={selectedRow.holding}
            valuation={selectedRow.val}
            quote={quotes[selectedRow.holding.id]}
            onClose={() => setSelectedId(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
