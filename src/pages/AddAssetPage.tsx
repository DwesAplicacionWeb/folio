import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Gem,
  Landmark,
  LineChart,
  Loader2,
  PieChart,
  Search,
} from 'lucide-react';
import type {
  AssetCategory,
  CashPayoutFrequency,
  FundSubtype,
  MetalCode,
  MetalType,
  MetalUnit,
  RateType,
  SearchResultItem,
  TransactionType,
} from '../types/portfolio.ts';
import { resolveFundSubtype } from '../components/ui/AssetAvatar.tsx';
import { usePortfolioStore } from '../store/usePortfolioStore.ts';
import { refreshPortfolioMarketData, searchMarketAssets } from '../lib/marketClient.ts';
import { inferDefaultWithholding, normalizeSymbol } from '../lib/symbolNormalizer.ts';
import { CATEGORY_SHORT_LABELS, formatEur, formatPct, toIsoDate } from '../lib/format.ts';
import { getPeriodicInterestRate } from '../lib/finance.ts';

interface AddAssetPageProps {
  onAdded: () => void;
}

const CATEGORIES: Array<{ id: AssetCategory; label: string; icon: typeof LineChart }> = [
  { id: 'stock_etf', label: CATEGORY_SHORT_LABELS.stock_etf, icon: LineChart },
  { id: 'fund', label: CATEGORY_SHORT_LABELS.fund, icon: PieChart },
  { id: 'crypto', label: CATEGORY_SHORT_LABELS.crypto, icon: Coins },
  { id: 'metal', label: CATEGORY_SHORT_LABELS.metal, icon: Gem },
  { id: 'cash', label: CATEGORY_SHORT_LABELS.cash, icon: Landmark },
];

export function AddAssetPage({ onAdded }: AddAssetPageProps) {
  const holdings = usePortfolioStore((s) => s.holdings);
  const addHolding = usePortfolioStore((s) => s.addHolding);
  const recordTransaction = usePortfolioStore((s) => s.recordTransaction);
  const defaultWithholding = usePortfolioStore((s) => s.settings.defaultWithholdingPct);
  const defaultIrpfPct = usePortfolioStore((s) => s.settings.irpfPct);

  const [mode, setMode] = useState<'new' | 'tx'>('new');
  const [category, setCategory] = useState<AssetCategory>('stock_etf');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);

  // Common form fields
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [isin, setIsin] = useState('');
  const [morningstarId, setMorningstarId] = useState('');
  const [exchange, setExchange] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [quantity, setQuantity] = useState('');
  const [avgBuyPrice, setAvgBuyPrice] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [useManualPrice, setUseManualPrice] = useState(false);
  const [withholdingTaxPct, setWithholdingTaxPct] = useState(String(defaultWithholding));
  const [coinId, setCoinId] = useState('');

  // Metal fields
  const [metalType, setMetalType] = useState<MetalType>('physical');
  const [metalCode, setMetalCode] = useState<MetalCode>('XAU');
  const [metalUnit, setMetalUnit] = useState<MetalUnit>('grams');
  const [purity, setPurity] = useState('999.9');
  const [fundSubtype, setFundSubtype] = useState<FundSubtype>('investment_fund');

  // Cash fields
  const [bankName, setBankName] = useState('');
  const [rateType, setRateType] = useState<RateType>('TAE');
  const [annualRatePct, setAnnualRatePct] = useState('3.00');
  const [remuneratedCap, setRemuneratedCap] = useState('');
  const [payoutFrequency, setPayoutFrequency] = useState<CashPayoutFrequency>('monthly');
  const [payoutDay, setPayoutDay] = useState('1');
  const [cashTaxPct, setCashTaxPct] = useState(String(defaultIrpfPct));
  const [autoCreditInterest, setAutoCreditInterest] = useState(true);
  const [creditInterestNet, setCreditInterestNet] = useState(true);

  // Existing tx fields
  const [txHoldingId, setTxHoldingId] = useState(holdings[0]?.id ?? '');
  const [txType, setTxType] = useState<TransactionType>('buy');
  const [txQty, setTxQty] = useState('');
  const [txPrice, setTxPrice] = useState('');
  const [txFees, setTxFees] = useState('0');
  const [txDate, setTxDate] = useState(toIsoDate(new Date()));
  const [txNotes, setTxNotes] = useState('');

  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (holdings.length > 0 && !holdings.some((h) => h.id === txHoldingId)) {
      setTxHoldingId(holdings[0].id);
    }
  }, [holdings, txHoldingId]);

  const selectedTxHolding = holdings.find((h) => h.id === txHoldingId);

  useEffect(() => {
    if (category === 'cash' || mode !== 'new') {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const items = await searchMarketAssets(query, category);
        setResults(items);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, category, mode]);

  const handleSelectResult = (item: SearchResultItem) => {
    setSymbol(item.symbol);
    setName(item.name);
    setCurrency(item.currency || 'EUR');
    setIsin(item.isin ?? '');
    setMorningstarId(item.morningstarId ?? '');
    setExchange(item.exchange ?? '');
    if (item.coinId) setCoinId(item.coinId);
    if (item.metalCode) {
      setMetalCode(item.metalCode);
      setMetalType(item.metalType ?? 'physical');
      setCurrency('EUR');
    } else if (item.category === 'metal') {
      setMetalType('etc');
    }
    if (item.category === 'stock_etf') {
      setWithholdingTaxPct(String(inferDefaultWithholding(item.symbol, item.isin, item.exchange)));
    }
    if (item.category === 'fund') {
      setFundSubtype(resolveFundSubtype({ name: item.name, symbol: item.symbol }));
    }
    setQuery('');
    setResults([]);
  };

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const qty = Number.parseFloat(quantity.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback('Introduce una cantidad válida mayor que 0.');
      return;
    }

    if (category === 'cash') {
      const rate = Number.parseFloat(annualRatePct.replace(',', '.'));
      const cap = Number.parseFloat(remuneratedCap.replace(',', '.'));
      const day = Number.parseInt(payoutDay, 10);
      const tax = Number.parseFloat(cashTaxPct.replace(',', '.'));
      addHolding({
        category: 'cash',
        name: name.trim() || bankName.trim() || 'Cuenta remunerada',
        symbol: 'EUR',
        bankName: bankName.trim() || undefined,
        currency: 'EUR',
        quantity: qty,
        avgBuyPrice: 1,
        rateType,
        annualRatePct: Number.isFinite(rate) ? Math.max(0, rate) : 0,
        remuneratedCap: Number.isFinite(cap) && cap > 0 ? cap : undefined,
        payoutFrequency,
        payoutDay: Number.isFinite(day) ? Math.max(1, Math.min(31, day)) : 1,
        cashWithholdingPct: Number.isFinite(tax) ? Math.max(0, Math.min(100, tax)) : undefined,
        autoCreditInterest,
        creditInterestNet,
        lastInterestCreditedDate: toIsoDate(new Date()),
      });
      void refreshPortfolioMarketData({ includeFunds: false });
      onAdded();
      return;
    }

    const rawSym = category === 'metal' && metalType === 'physical' ? metalCode : symbol.trim() || query.trim();
    if (!rawSym) {
      setFeedback('Selecciona o introduce un ticker / ISIN / código.');
      return;
    }

    const norm = normalizeSymbol(rawSym, category);
    const avg = Number.parseFloat(avgBuyPrice.replace(',', '.'));
    const man = Number.parseFloat(manualPrice.replace(',', '.'));
    const wh = Number.parseFloat(withholdingTaxPct.replace(',', '.'));
    const pur = Number.parseFloat(purity.replace(',', '.'));

    addHolding({
      category,
      name: name.trim() || norm.knownName || rawSym.toUpperCase(),
      symbol: rawSym.toUpperCase(),
      isin: isin.trim() || norm.isin,
      morningstarId: morningstarId.trim() || norm.morningstarId,
      exchange: exchange.trim() || undefined,
      currency: currency.toUpperCase() || 'EUR',
      quantity: qty,
      avgBuyPrice: Number.isFinite(avg) && avg >= 0 ? avg : 0,
      manualPrice: Number.isFinite(man) && man > 0 ? man : undefined,
      useManualPrice,
      withholdingTaxPct: category === 'stock_etf' && Number.isFinite(wh) ? wh : undefined,
      coinId: category === 'crypto' ? coinId || undefined : undefined,
      fundSubtype: category === 'fund' ? fundSubtype : undefined,
      metalType: category === 'metal' ? metalType : undefined,
      metalCode: category === 'metal' && metalType === 'physical' ? metalCode : undefined,
      unit: category === 'metal' && metalType === 'physical' ? metalUnit : undefined,
      purity: category === 'metal' && metalType === 'physical' && Number.isFinite(pur) ? pur : undefined,
    });

    void refreshPortfolioMarketData({ includeFunds: category === 'fund', force: true });
    onAdded();
  };

  const handleSubmitTx = (e: React.FormEvent) => {
    e.preventDefault();
    const target = holdings.find((h) => h.id === txHoldingId);
    if (!target) {
      setFeedback('Selecciona una posición.');
      return;
    }
    const qty = Number.parseFloat(txQty.replace(',', '.'));
    const px = Number.parseFloat(txPrice.replace(',', '.'));
    const fees = Number.parseFloat(txFees.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback('Introduce una cantidad válida mayor que 0.');
      return;
    }

    recordTransaction({
      holdingId: target.id,
      type: txType,
      date: txDate,
      quantity: qty,
      pricePerUnit: target.category === 'cash' ? 1 : Number.isFinite(px) && px >= 0 ? px : target.avgBuyPrice,
      fees: Number.isFinite(fees) && fees > 0 ? fees : 0,
      currency: target.currency,
      notes: txNotes.trim() || undefined,
    });
    onAdded();
  };

  return (
    <div className="space-y-4">
      {/* Mode switch */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => { setMode('new'); setFeedback(null); }}
          className={`rounded-xl py-2 transition ${mode === 'new' ? 'bg-emerald-500 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
        >
          Nuevo activo
        </button>
        <button
          type="button"
          onClick={() => { setMode('tx'); setFeedback(null); if (!txHoldingId && holdings[0]) setTxHoldingId(holdings[0].id); }}
          className={`rounded-xl py-2 transition ${mode === 'tx' ? 'bg-emerald-500 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
        >
          Registrar operación
        </button>
      </div>

      {mode === 'new' ? (
        <form onSubmit={handleSubmitNew} className="space-y-4">
          {/* Category grid */}
          <div className="grid grid-cols-5 gap-1.5">
            {CATEGORIES.map(({ id, label, icon: Icon }) => {
              const active = category === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setCategory(id);
                    setSymbol('');
                    setName('');
                    setIsin('');
                    setMorningstarId('');
                    setQuery('');
                    setResults([]);
                    if (id === 'cash') setCurrency('EUR');
                    if (id === 'metal') setCurrency('EUR');
                  }}
                  className={`flex flex-col items-center gap-1 rounded-2xl border py-2.5 px-1 text-[10px] font-semibold transition ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          {/* Search box (not for cash) */}
          {category !== 'cash' && (
            <div className="surface-card rounded-2xl p-3.5 space-y-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Buscador ({category === 'fund' ? 'ISIN o ID 0P…' : category === 'crypto' ? 'BTC, ETH, SOL…' : category === 'metal' ? 'Oro, plata, XAU o ETC' : 'Ticker o ISIN'})
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    category === 'fund'
                      ? 'Ej. IE00BYX5MX67 o 0P0001LIG7.MC'
                      : category === 'crypto'
                        ? 'Ej. Bitcoin, BTC, Solana…'
                        : category === 'metal'
                          ? 'Ej. Oro, plata, SGLN.L…'
                          : 'Ej. URNU.XETRA, AAPL, IBE.MC…'
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 pl-9 pr-9 text-sm outline-none focus:border-emerald-500"
                />
                {searching && (
                  <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-emerald-500" />
                )}
              </div>

              {results.length > 0 && (
                <div className="max-h-56 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  {results.map((item) => (
                    <button
                      key={`${item.symbol}-${item.resolvedSymbol}`}
                      type="button"
                      onClick={() => handleSelectResult(item)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-[var(--bg-card)]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{item.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {item.symbol}
                          {item.exchange ? ` · ${item.exchange}` : ''}
                          {` · ${item.currency}`}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-md bg-[var(--bg-card)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]">
                        {item.source}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Category-specific form */}
          <div className="surface-card space-y-3 rounded-2xl p-4 text-xs">
            {category === 'cash' ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Nombre de la cuenta</span>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Cuenta Remunerada"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Banco (opcional)</span>
                    <input
                      type="text"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="MyInvestor, Trade Rep…"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Saldo actual (€)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="5000"
                      required
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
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
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Tipo</span>
                    <select
                      value={rateType}
                      onChange={(e) => setRateType(e.target.value as RateType)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-sm outline-none"
                    >
                      <option value="TAE">TAE</option>
                      <option value="TIN">TIN</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Interés (%)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={annualRatePct}
                      onChange={(e) => setAnnualRatePct(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Día abono</span>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={payoutDay}
                      onChange={(e) => setPayoutDay(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Frecuencia de liquidación</span>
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
                    <span className="mb-1 block text-[var(--text-secondary)]">Impuestos / Retención (%)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cashTaxPct}
                      onChange={(e) => setCashTaxPct(e.target.value)}
                      placeholder={String(defaultIrpfPct)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                    />
                  </label>
                </div>

                {(() => {
                  const rVal = Math.max(0, Number.parseFloat(annualRatePct.replace(',', '.')) || 0);
                  const tVal = Math.max(0, Math.min(100, Number.parseFloat(cashTaxPct.replace(',', '.')) || 0));
                  const qVal = Math.max(0, Number.parseFloat(quantity.replace(',', '.')) || 0);
                  const capVal = Number.parseFloat(remuneratedCap.replace(',', '.'));
                  const remBal = Number.isFinite(capVal) && capVal > 0 ? Math.min(qVal, capVal) : qVal;
                  const netRate = rVal * (1 - tVal / 100);
                  const monthlyNet = remBal * getPeriodicInterestRate(rVal, rateType, 'monthly') * (1 - tVal / 100);
                  return (
                    <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/8 px-3 py-2 text-[11px] text-indigo-300 tabular-nums">
                      Tipo neto efectivo: <strong>{formatPct(netRate)}</strong> (tras {formatPct(tVal)} imp.)
                      {qVal > 0 && (
                        <span className="block text-[10px] text-indigo-300/80">
                          Estimado mensual neto: +{formatEur(monthlyNet)}
                        </span>
                      )}
                    </div>
                  );
                })()}

                <div className="surface-elevated space-y-2 rounded-xl p-3">
                  <label className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Sumar intereses automáticamente al saldo (día {payoutDay || 1})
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
              </>
            ) : (
              <>
                {category === 'fund' && (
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

                {category === 'metal' && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => { setMetalType('physical'); setSymbol(metalCode); }}
                      className={`rounded-xl border py-2 font-semibold ${metalType === 'physical' ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'}`}
                    >
                      Metal físico
                    </button>
                    <button
                      type="button"
                      onClick={() => setMetalType('etc')}
                      className={`rounded-xl border py-2 font-semibold ${metalType === 'etc' ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'}`}
                    >
                      ETC / ETF metal
                    </button>
                  </div>
                )}

                {category === 'metal' && metalType === 'physical' ? (
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block">
                      <span className="mb-1 block text-[var(--text-secondary)]">Metal</span>
                      <select
                        value={metalCode}
                        onChange={(e) => {
                          const c = e.target.value as MetalCode;
                          setMetalCode(c);
                          setSymbol(c);
                        }}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-sm outline-none"
                      >
                        <option value="XAU">Oro (XAU)</option>
                        <option value="XAG">Plata (XAG)</option>
                        <option value="XPT">Platino (XPT)</option>
                        <option value="XPD">Paladio (XPD)</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[var(--text-secondary)]">Unidad</span>
                      <select
                        value={metalUnit}
                        onChange={(e) => setMetalUnit(e.target.value as MetalUnit)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-sm outline-none"
                      >
                        <option value="grams">Gramos</option>
                        <option value="troy_oz">Oz troy</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[var(--text-secondary)]">Pureza (‰)</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={purity}
                        onChange={(e) => setPurity(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1 block text-[var(--text-secondary)]">Ticker / ISIN</span>
                      <input
                        type="text"
                        value={symbol}
                        onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                        placeholder={category === 'fund' ? 'IE00BYX5MX67' : 'AAPL'}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm uppercase outline-none focus:border-emerald-500"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[var(--text-secondary)]">Moneda</span>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
                      >
                        <option value="EUR">EUR</option>
                        <option value="USD">USD</option>
                        <option value="GBP">GBP</option>
                        <option value="GBX">GBX (peniques)</option>
                        <option value="CHF">CHF</option>
                      </select>
                    </label>
                  </div>
                )}

                <label className="block">
                  <span className="mb-1 block text-[var(--text-secondary)]">Nombre</span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={category === 'metal' && metalType === 'physical' ? 'Lingote Oro 10g' : 'Se autocompleta al buscar'}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none focus:border-emerald-500"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">
                      {category === 'metal' && metalType === 'physical'
                        ? `Cantidad (${metalUnit === 'troy_oz' ? 'oz' : 'g'})`
                        : 'Cantidad'}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="0.00"
                      required
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Precio medio ({currency})</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={avgBuyPrice}
                      onChange={(e) => setAvgBuyPrice(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>

                {category === 'stock_etf' && (
                  <label className="block">
                    <span className="mb-1 block text-[var(--text-secondary)]">Retención en origen dividendos (%)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={withholdingTaxPct}
                      onChange={(e) => setWithholdingTaxPct(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  </label>
                )}

                <div className="surface-elevated space-y-2 rounded-xl p-3">
                  <label className="flex items-center justify-between">
                    <span className="font-medium text-[var(--text-secondary)]">Precio manual (si no está en API)</span>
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
                      placeholder={`Precio unitario en ${currency}`}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
                    />
                  )}
                </div>
              </>
            )}

            {feedback && (
              <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-500">
                {feedback}
              </p>
            )}

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-white transition hover:bg-emerald-600 active:scale-[0.99]"
            >
              <CheckCircle2 className="h-4 w-4" />
              Añadir a mi cartera
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmitTx} className="surface-card space-y-3 rounded-2xl p-4 text-xs">
          <label className="block">
            <span className="mb-1 block text-[var(--text-secondary)]">Posición</span>
            <select
              value={txHoldingId}
              onChange={(e) => setTxHoldingId(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
            >
              {holdings.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.symbol})
                </option>
              ))}
            </select>
          </label>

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

          <div className={`grid gap-3 ${selectedTxHolding?.category === 'cash' ? 'grid-cols-1' : 'grid-cols-2'}`}>
            <label className="block">
              <span className="mb-1 block text-[var(--text-secondary)]">
                {selectedTxHolding?.category === 'cash' ? 'Importe (€)' : 'Cantidad / Importe'}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={txQty}
                onChange={(e) => setTxQty(e.target.value)}
                required
                placeholder="0.00"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none focus:border-emerald-500"
              />
            </label>
            {selectedTxHolding?.category !== 'cash' && (
              <label className="block">
                <span className="mb-1 block text-[var(--text-secondary)]">Precio unitario</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={txPrice}
                  onChange={(e) => setTxPrice(e.target.value)}
                  placeholder="Auto"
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
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[var(--text-secondary)]">Comisión</span>
              <input
                type="text"
                inputMode="decimal"
                value={txFees}
                onChange={(e) => setTxFees(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-[var(--text-secondary)]">Notas</span>
            <input
              type="text"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              placeholder="Ej. DCA mensual"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm outline-none"
            />
          </label>

          {feedback && (
            <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-500">
              {feedback}
            </p>
          )}

          <button
            type="submit"
            className="w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-white transition hover:bg-emerald-600 active:scale-[0.99]"
          >
            Guardar operación
          </button>
        </form>
      )}
    </div>
  );
}
