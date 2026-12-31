import { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type {
  CashPayoutFrequency,
  FundSubtype,
  Holding,
  HoldingValuation,
  PayoutFrequency,
  QuoteData,
  TransactionType,
} from '../../types/portfolio.ts';
import { usePortfolioStore } from '../../store/usePortfolioStore.ts';
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatEur,
  formatPct,
  formatQuantity,
  formatShortDate,
  toIsoDate,
} from '../../lib/format.ts';
import { AssetAvatar, resolveFundSubtype } from '../ui/AssetAvatar.tsx';
import { StatusBadge } from '../ui/StatusBadge.tsx';

interface HoldingDetailModalProps {
  holding: Holding;
  valuation: HoldingValuation;
  quote?: QuoteData;
  onClose: () => void;
}

type ModalMode = 'summary' | 'edit' | 'tx';

export function HoldingDetailModal({
  holding,
  valuation,
  quote,
  onClose,
}: HoldingDetailModalProps) {
  const updateHolding = usePortfolioStore((s) => s.updateHolding);
  const deleteHolding = usePortfolioStore((s) => s.deleteHolding);
  const recordTransaction = usePortfolioStore((s) => s.recordTransaction);
  const creditCashInterestNow = usePortfolioStore((s) => s.creditCashInterestNow);
  const allTransactions = usePortfolioStore((s) => s.transactions);
  const defaultIrpfPct = usePortfolioStore((s) => s.settings.irpfPct);
  const hideAmounts = usePortfolioStore((s) => Boolean(s.settings.hideAmounts));
  const maskEur = (v: number, signed = false) => (hideAmounts ? '•••• €' : formatEur(v, signed));
  const maskCurr = (v: number, c: string) => (hideAmounts ? '••••' : formatCurrency(v, c));
  const maskQty = (q: number) => (hideAmounts ? '•••' : formatQuantity(q));

  const [mode, setMode] = useState<ModalMode>('summary');
  const [name, setName] = useState(holding.name);
  const [quantity, setQuantity] = useState(String(holding.quantity));
  const [avgBuyPrice, setAvgBuyPrice] = useState(String(holding.avgBuyPrice));
  const [withholdingTaxPct, setWithholdingTaxPct] = useState(String(holding.withholdingTaxPct ?? 0));
  const [useManualPrice, setUseManualPrice] = useState(Boolean(holding.useManualPrice));
  const [manualPrice, setManualPrice] = useState(
    holding.manualPrice !== undefined ? String(holding.manualPrice) : String(valuation.unitPriceNative.toFixed(4)),
  );
  const [annualRatePct, setAnnualRatePct] = useState(String(holding.annualRatePct ?? 0));
  const [remuneratedCap, setRemuneratedCap] = useState(holding.remuneratedCap ? String(holding.remuneratedCap) : '');
  const [payoutFrequency, setPayoutFrequency] = useState<CashPayoutFrequency>(holding.payoutFrequency ?? 'monthly');
  const [payoutDay, setPayoutDay] = useState(String(holding.payoutDay ?? 1));
  const [cashTaxPct, setCashTaxPct] = useState(String(holding.cashWithholdingPct ?? defaultIrpfPct));
  const [autoCreditInterest, setAutoCreditInterest] = useState(holding.autoCreditInterest !== false);
  const [creditInterestNet, setCreditInterestNet] = useState(holding.creditInterestNet !== false);
  const [purity, setPurity] = useState(String(holding.purity ?? 999.9));
  const [fundSubtype, setFundSubtype] = useState<FundSubtype>(() => resolveFundSubtype(holding));
  const [logoUrl, setLogoUrl] = useState(holding.logoUrl ?? '');
  const [divAnnual, setDivAnnual] = useState(String(holding.dividendOverride?.annualPerShare ?? ''));
  const [divFreq, setDivFreq] = useState<PayoutFrequency>(holding.dividendOverride?.frequency ?? 'quarterly');

  // Tx state
  const [txType, setTxType] = useState<TransactionType>(holding.category === 'cash' ? 'contribution' : 'buy');
  const [txQty, setTxQty] = useState('');
  const [txPrice, setTxPrice] = useState(
    holding.category === 'cash' ? '1' : String(valuation.unitPriceNative > 0 ? Number(valuation.unitPriceNative.toFixed(4)) : holding.avgBuyPrice),
  );
  const [txFees, setTxFees] = useState('0');
  const [txDate, setTxDate] = useState(toIsoDate(new Date()));
  const [txNotes, setTxNotes] = useState('');

  const holdingTxs = allTransactions.filter((t) => t.holdingId === holding.id).slice(0, 6);

  const handleSaveEdit = () => {
    const qVal = Number.parseFloat(quantity.replace(',', '.'));
    const aVal = Number.parseFloat(avgBuyPrice.replace(',', '.'));
    const wVal = Number.parseFloat(withholdingTaxPct.replace(',', '.'));
    const mVal = Number.parseFloat(manualPrice.replace(',', '.'));
    const rVal = Number.parseFloat(annualRatePct.replace(',', '.'));
    const capVal = Number.parseFloat(remuneratedCap.replace(',', '.'));
    const dayVal = Number.parseInt(payoutDay, 10);
    const cashTaxVal = Number.parseFloat(cashTaxPct.replace(',', '.'));
    const purityVal = Number.parseFloat(purity.replace(',', '.'));
    const divVal = Number.parseFloat(divAnnual.replace(',', '.'));

    updateHolding(holding.id, {
      name: name.trim() || holding.name,
      quantity: Number.isFinite(qVal) && qVal >= 0 ? qVal : holding.quantity,
      avgBuyPrice: holding.category === 'cash' ? 1 : Number.isFinite(aVal) && aVal >= 0 ? aVal : holding.avgBuyPrice,
      withholdingTaxPct: Number.isFinite(wVal) ? Math.max(0, Math.min(100, wVal)) : holding.withholdingTaxPct,
      useManualPrice,
      manualPrice: Number.isFinite(mVal) && mVal > 0 ? mVal : holding.manualPrice,
      annualRatePct: holding.category === 'cash' && Number.isFinite(rVal) ? rVal : holding.annualRatePct,
      remuneratedCap: holding.category === 'cash' && Number.isFinite(capVal) && capVal > 0 ? capVal : undefined,
      payoutFrequency: holding.category === 'cash' ? payoutFrequency : holding.payoutFrequency,
      payoutDay: holding.category === 'cash' && Number.isFinite(dayVal) ? Math.max(1, Math.min(31, dayVal)) : holding.payoutDay,
      cashWithholdingPct:
        holding.category === 'cash'
          ? cashTaxPct.trim() === ''
            ? undefined
            : Number.isFinite(cashTaxVal)
              ? Math.max(0, Math.min(100, cashTaxVal))
              : holding.cashWithholdingPct
          : holding.cashWithholdingPct,
      autoCreditInterest: holding.category === 'cash' ? autoCreditInterest : holding.autoCreditInterest,
      creditInterestNet: holding.category === 'cash' ? creditInterestNet : holding.creditInterestNet,
      purity: holding.category === 'metal' && Number.isFinite(purityVal) ? purityVal : holding.purity,
      fundSubtype: holding.category === 'fund' ? fundSubtype : holding.fundSubtype,
      logoUrl: logoUrl.trim() || undefined,
      dividendOverride:
        holding.category === 'stock_etf' && Number.isFinite(divVal) && divVal > 0
          ? { annualPerShare: divVal, frequency: divFreq }
          : holding.category === 'stock_etf' && divAnnual === ''
            ? undefined
            : holding.dividendOverride,
    });
    setMode('summary');
  };

  const handleSaveTx = () => {
    const qty = Number.parseFloat(txQty.replace(',', '.'));
    const px = Number.parseFloat(txPrice.replace(',', '.'));
    const fees = Number.parseFloat(txFees.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) return;

    recordTransaction({
      holdingId: holding.id,
      type: txType,
      date: txDate,
      quantity: qty,
      pricePerUnit: holding.category === 'cash' ? 1 : Number.isFinite(px) && px >= 0 ? px : valuation.unitPriceNative,
      fees: Number.isFinite(fees) && fees > 0 ? fees : 0,
      currency: holding.currency,
      notes: txNotes.trim() || undefined,
    });
    onClose();
  };

  const handleDelete = () => {
    if (window.confirm(`¿Eliminar "${holding.name}" de tu cartera?`)) {
      deleteHolding(holding.id);
      onClose();
    }
  };

  const isPos = valuation.pnlEur >= 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <AssetAvatar holding={holding} size="lg" />
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  {holding.category === 'fund'
                    ? resolveFundSubtype(holding) === 'pension_plan'
                      ? 'Plan de pensiones'
                      : 'Fondo de inversión'
                    : CATEGORY_LABELS[holding.category]}
                </span>
                <StatusBadge status={valuation.marketStatus} />
              </div>
              <h2 className="truncate text-base font-bold">{holding.name}</h2>
              <p className="text-xs text-[var(--text-muted)]">
                {holding.symbol}
                {quote?.resolvedSymbol && quote.resolvedSymbol !== holding.symbol ? ` → ${quote.resolvedSymbol}` : ''}
                {holding.isin ? ` · ${holding.isin}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-elevated)] p-1 text-xs font-semibold">
          {([
            ['summary', 'Resumen'],
            ['tx', 'Operación'],
            ['edit', 'Editar'],
          ] as Array<[ModalMode, string]>).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-lg py-1.5 transition ${
                mode === m
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'summary' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="surface-elevated rounded-xl p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Valor actual</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">{maskEur(valuation.valueEur)}</p>
              </div>
              <div className="surface-elevated rounded-xl p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Plusvalía total</p>
                <p className={`mt-0.5 text-lg font-bold tabular-nums ${isPos ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                  {hideAmounts ? formatPct(valuation.pnlPct, true) : formatEur(valuation.pnlEur, true)}
                </p>
                {!hideAmounts && (
                  <p className={`text-[11px] tabular-nums ${isPos ? 'text-emerald-500/80' : 'text-rose-500/80'}`}>
                    {formatPct(valuation.pnlPct, true)}
                  </p>
                )}
              </div>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] text-xs">
              <div className="flex justify-between px-3.5 py-2.5">
                <span className="text-[var(--text-secondary)]">
                  {holding.category === 'cash' ? 'Saldo' : holding.category === 'metal' && holding.metalType === 'physical' ? `Cantidad (${holding.unit === 'troy_oz' ? 'oz troy' : 'g'})` : 'Títulos / participaciones'}
                </span>
                <span className="font-semibold tabular-nums">{maskQty(holding.quantity)}</span>
              </div>
              {holding.category !== 'cash' && (
                <>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Precio actual</span>
                    <span className="font-semibold tabular-nums">
                      {holding.category === 'metal' && holding.metalType === 'physical'
                        ? `${maskEur(valuation.unitPriceEur)} / ${holding.unit === 'troy_oz' ? 'oz' : 'g'}`
                        : maskCurr(valuation.unitPriceNative, valuation.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Precio medio compra</span>
                    <span className="font-semibold tabular-nums">{maskCurr(holding.avgBuyPrice, holding.currency)}</span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Coste invertido</span>
                    <span className="font-semibold tabular-nums">{maskEur(valuation.costEur)}</span>
                  </div>
                </>
              )}
              {holding.category === 'cash' && (() => {
                const effTax = holding.cashWithholdingPct ?? defaultIrpfPct;
                const grossRate = holding.annualRatePct ?? 0;
                const netRate = grossRate * (1 - effTax / 100);
                return (
                <>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Tipo bruto ({holding.rateType ?? 'TAE'})</span>
                    <span className="font-semibold tabular-nums">{formatPct(grossRate)}</span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Impuestos aplicados</span>
                    <span className="font-semibold tabular-nums">{formatPct(effTax)}</span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Tipo neto efectivo</span>
                    <span className="font-semibold tabular-nums text-indigo-400">{formatPct(netRate)}</span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Interés anual est. (bruto / neto)</span>
                    <span className="font-semibold tabular-nums text-indigo-400">
                      {maskEur(valuation.interestAnnualGrossEur)} / {maskEur(valuation.interestAnnualNetEur)}
                    </span>
                  </div>
                  {holding.remuneratedCap && (
                    <div className="flex justify-between px-3.5 py-2.5">
                      <span className="text-[var(--text-secondary)]">Límite remunerado</span>
                      <span className="font-semibold tabular-nums">{maskEur(holding.remuneratedCap)}</span>
                    </div>
                  )}
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Abono automático</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {holding.autoCreditInterest === false
                        ? 'Desactivado'
                        : `Día ${holding.payoutDay ?? 1} (${holding.creditInterestNet === false ? 'Bruto' : 'Neto'})`}
                    </span>
                  </div>
                  {holding.lastInterestCreditedDate && (
                    <div className="flex justify-between px-3.5 py-2.5">
                      <span className="text-[var(--text-secondary)]">Último abono registrado</span>
                      <span className="font-medium tabular-nums">{formatShortDate(holding.lastInterestCreditedDate)}</span>
                    </div>
                  )}
                </>
                );
              })()}
              {valuation.dividendAnnualGrossEur > 0 && (
                <>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Dividendo anual (bruto / neto)</span>
                    <span className="font-semibold tabular-nums text-emerald-400">
                      {maskEur(valuation.dividendAnnualGrossEur)} / {maskEur(valuation.dividendAnnualNetEur)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Yield / Yield on Cost</span>
                    <span className="font-semibold tabular-nums">
                      {formatPct(valuation.dividendYieldPct)} · {formatPct(valuation.yieldOnCostPct)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2.5">
                    <span className="text-[var(--text-secondary)]">Retención en origen</span>
                    <span className="font-semibold tabular-nums">{formatPct(holding.withholdingTaxPct ?? 0)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between px-3.5 py-2.5">
                <span className="text-[var(--text-secondary)]">Fuente</span>
                <span className="font-medium text-[var(--text-primary)]">{valuation.source}</span>
              </div>
            </div>

            {holdingTxs.length > 0 && (
              <div>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Últimos movimientos
                </h3>
                <div className="space-y-1.5">
                  {holdingTxs.map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                      <div>
                        <span className={`font-semibold ${tx.type === 'interest' ? 'text-indigo-400' : ''}`}>
                          {tx.type === 'buy'
                            ? 'Compra'
                            : tx.type === 'sell'
                              ? 'Venta'
                              : tx.type === 'interest'
                                ? 'Interés abonado'
                                : 'Aportación'}
                        </span>
                        <span className="ml-2 text-[var(--text-muted)]">{formatShortDate(tx.date)}</span>
                      </div>
                      <span className={`tabular-nums ${tx.type === 'interest' ? 'font-bold text-indigo-400' : 'text-[var(--text-secondary)]'}`}>
                        {hideAmounts
                          ? '••••'
                          : tx.type === 'interest'
                            ? `+${formatEur(tx.quantity)}`
                            : `${formatQuantity(tx.quantity)} × ${formatCurrency(tx.pricePerUnit, tx.currency)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {holding.category === 'cash' && (holding.annualRatePct ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => {
                  const amt = creditCashInterestNow(holding.id);
                  if (amt > 0) onClose();
                }}
                className="w-full rounded-xl border border-indigo-500/35 bg-indigo-500/10 py-2.5 text-xs font-semibold text-indigo-400 transition hover:bg-indigo-500/20"
              >
                Registrar abono de interés ahora
              </button>
            )}

            <button
              type="button"
              onClick={handleDelete}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar posición
            </button>
          </div>
        )}

        {mode === 'tx' && (
          <div className="mt-4 space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-1.5">
              {([
                ['buy', 'Compra'],
                ['contribution', 'Aportación'],
                ['sell', 'Venta'],
              ] as Array<[TransactionType, string]>).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTxType(t)}
                  className={`rounded-xl border py-2 font-semibold transition ${
                    txType === t
                      ? t === 'sell'
                        ? 'border-rose-500 bg-rose-500/15 text-rose-400'
                        : 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">
                  {holding.category === 'cash' ? 'Importe (€)' : 'Cantidad'}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={txQty}
                  onChange={(e) => setTxQty(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                />
              </label>
              {holding.category !== 'cash' && (
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Precio ({holding.currency})</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={txPrice}
                    onChange={(e) => setTxPrice(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">Fecha</span>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
              </label>
              {holding.category !== 'cash' && (
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Comisión ({holding.currency})</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={txFees}
                    onChange={(e) => setTxFees(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                  />
                </label>
              )}
            </div>

            <label className="block">
              <span className="mb-1 block text-[var(--text-secondary)]">Notas (opcional)</span>
              <input
                type="text"
                value={txNotes}
                onChange={(e) => setTxNotes(e.target.value)}
                placeholder="Ej. Aportación mensual"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
              />
            </label>

            <button
              type="button"
              onClick={handleSaveTx}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-600 active:scale-[0.99]"
            >
              Guardar operación
            </button>
          </div>
        )}

        {mode === 'edit' && (
          <div className="mt-4 space-y-3 text-xs">
            <label className="block">
              <span className="mb-1 block text-[var(--text-secondary)]">Nombre</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">
                  {holding.category === 'cash' ? 'Saldo (€)' : 'Cantidad'}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                />
              </label>
              {holding.category !== 'cash' && (
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Precio medio ({holding.currency})</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={avgBuyPrice}
                    onChange={(e) => setAvgBuyPrice(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                  />
                </label>
              )}
            </div>

            {holding.category === 'stock_etf' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Retención origen (%)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={withholdingTaxPct}
                      onChange={(e) => setWithholdingTaxPct(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Dividendo anual manual</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={divAnnual}
                      onChange={(e) => setDivAnnual(e.target.value)}
                      placeholder="Auto API"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>
                {divAnnual !== '' && (
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Frecuencia dividendo manual</span>
                    <select
                      value={divFreq}
                      onChange={(e) => setDivFreq(e.target.value as PayoutFrequency)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
                    >
                      <option value="monthly">Mensual</option>
                      <option value="quarterly">Trimestral</option>
                      <option value="semiannual">Semestral</option>
                      <option value="annual">Anual</option>
                    </select>
                  </label>
                )}
              </>
            )}

            {holding.category === 'fund' && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFundSubtype('investment_fund')}
                  className={`rounded-xl border py-2 font-semibold transition ${
                    fundSubtype === 'investment_fund'
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  Fondo de inversión
                </button>
                <button
                  type="button"
                  onClick={() => setFundSubtype('pension_plan')}
                  className={`rounded-xl border py-2 font-semibold transition ${
                    fundSubtype === 'pension_plan'
                      ? 'border-teal-500 bg-teal-500/15 text-teal-400'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  Plan de pensiones
                </button>
              </div>
            )}

            {holding.category === 'metal' && (holding.metalType ?? 'physical') === 'physical' && (
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">Pureza / Ley (‰)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={purity}
                  onChange={(e) => setPurity(e.target.value)}
                  placeholder="999.9"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                />
              </label>
            )}

            {holding.category === 'cash' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Tipo interés anual (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={annualRatePct}
                    onChange={(e) => setAnnualRatePct(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Límite remunerado (€)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={remuneratedCap}
                    onChange={(e) => setRemuneratedCap(e.target.value)}
                    placeholder="Sin límite"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Frecuencia liquidación</span>
                  <select
                    value={payoutFrequency}
                    onChange={(e) => setPayoutFrequency(e.target.value as CashPayoutFrequency)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
                  >
                    <option value="monthly">Mensual</option>
                    <option value="quarterly">Trimestral</option>
                    <option value="annual">Anual</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Día de abono</span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={payoutDay}
                    onChange={(e) => setPayoutDay(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
                  />
                </label>
                <label className="col-span-2 block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Impuestos / Retención intereses (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={cashTaxPct}
                    onChange={(e) => setCashTaxPct(e.target.value)}
                    placeholder={`Por defecto (${defaultIrpfPct} %)`}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                  {(() => {
                    const r = Math.max(0, Number.parseFloat(annualRatePct.replace(',', '.')) || 0);
                    const t = cashTaxPct.trim() === ''
                      ? defaultIrpfPct
                      : Math.max(0, Math.min(100, Number.parseFloat(cashTaxPct.replace(',', '.')) || 0));
                    return (
                      <span className="mt-1 block text-[10px] text-indigo-400 tabular-nums">
                        Tipo neto efectivo: {formatPct(r * (1 - t / 100))} (tras {formatPct(t)} impuestos)
                      </span>
                    );
                  })()}
                </label>
                <div className="col-span-2 surface-elevated space-y-2 rounded-xl p-3">
                  <label className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Sumar intereses automáticamente al saldo
                    </span>
                    <input
                      type="checkbox"
                      checked={autoCreditInterest}
                      onChange={(e) => setAutoCreditInterest(e.target.checked)}
                      className="h-4 w-4 accent-indigo-500"
                    />
                  </label>
                  {autoCreditInterest && (
                    <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setCreditInterestNet(true)}
                        className={`rounded-lg border py-1.5 transition ${
                          creditInterestNet
                            ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Neto (tras IRPF)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreditInterestNet(false)}
                        className={`rounded-lg border py-1.5 transition ${
                          !creditInterestNet
                            ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Bruto
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {(holding.category === 'stock_etf' ||
              holding.category === 'crypto' ||
              (holding.category === 'metal' && holding.metalType === 'etc')) && (
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">
                  Logo personalizado (dominio web o URL, opcional)
                </span>
                <input
                  type="text"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="Ej. redeia.com o https://..."
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
                />
                <span className="mt-1 block text-[10px] text-[var(--text-muted)]">
                  Déjalo vacío para buscar el logo automáticamente.
                </span>
              </label>
            )}

            {holding.category !== 'cash' && (
              <div className="surface-elevated space-y-2 rounded-xl p-3">
                <label className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">Usar precio manual (respaldo)</span>
                  <input
                    type="checkbox"
                    checked={useManualPrice}
                    onChange={(e) => setUseManualPrice(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                {useManualPrice && (
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualPrice}
                    onChange={(e) => setManualPrice(e.target.value)}
                    placeholder={`Precio en ${holding.currency}`}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveEdit}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-600 active:scale-[0.99]"
            >
              Guardar cambios
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
