import type {
  AssetCategory,
  CashPayoutFrequency,
  FxRates,
  Holding,
  HoldingValuation,
  IncomeEvent,
  IncomeSummary,
  MonthlyIncomePoint,
  PayoutFrequency,
  QuoteData,
  Transaction,
} from '../types/portfolio.ts';
import { MONTH_LABELS_ES, parseIsoDate, toIsoDate } from './format.ts';

export const GRAMS_PER_TROY_OZ = 31.1034768;

export const DEFAULT_FX_RATES: FxRates = {
  EUR: 1,
  USD: 1.08,
  GBP: 0.85,
  GBX: 85,
  CHF: 0.94,
  JPY: 165,
  CAD: 1.48,
  SEK: 11.4,
  DKK: 7.46,
  NOK: 11.7,
};

/**
 * Converts an amount in `currency` to EUR using `fxRates` (units of currency per 1 EUR).
 * Handles GBX / GBp (pence sterling) gracefully.
 */
export function convertToEur(amount: number, currency: string, fxRates: FxRates): number {
  if (!Number.isFinite(amount)) return 0;
  const code = currency.trim();
  if (!code || code.toUpperCase() === 'EUR') return amount;

  if (code === 'GBX' || code === 'GBp') {
    const gbpRate = fxRates.GBP ?? DEFAULT_FX_RATES.GBP;
    return gbpRate > 0 ? (amount / 100) / gbpRate : amount / 100;
  }

  const upper = code.toUpperCase();
  const rate = fxRates[upper] ?? DEFAULT_FX_RATES[upper];
  if (!rate || rate <= 0) return amount;
  return amount / rate;
}

/**
 * Converts physical metal quantity into pure troy ounces.
 */
export function physicalMetalToPureTroyOz(
  quantity: number,
  unit: 'grams' | 'troy_oz' = 'grams',
  purityPerMille = 999.9,
): number {
  const purityFactor = Math.max(0, Math.min(1000, purityPerMille)) / 1000;
  const troyOz = unit === 'grams' ? quantity / GRAMS_PER_TROY_OZ : quantity;
  return troyOz * purityFactor;
}

/**
 * Computes Spanish dividend / interest taxation:
 * 1) Foreign source withholding on gross amount (e.g. 15% US W-8BEN).
 * 2) Spanish IRPF (default 19%) applied to the remaining amount after source withholding
 *    (or full gross amount when withholdingPct = 0, matching typical Spanish broker cash credit).
 */
export function calculateDividendTax(
  grossEur: number,
  withholdingPct: number,
  irpfPct: number,
): { grossEur: number; withholdingEur: number; irpfEur: number; netEur: number } {
  const safeGross = Math.max(0, grossEur);
  const wRate = Math.max(0, Math.min(100, withholdingPct)) / 100;
  const iRate = Math.max(0, Math.min(100, irpfPct)) / 100;

  const withholdingEur = safeGross * wRate;
  const afterWithholding = Math.max(0, safeGross - withholdingEur);
  const irpfEur = afterWithholding * iRate;
  const netEur = Math.max(0, afterWithholding - irpfEur);

  return {
    grossEur: safeGross,
    withholdingEur,
    irpfEur,
    netEur,
  };
}

/**
 * Converts TAE (effective annual rate) to periodic nominal rate matching payoutFrequency.
 * For TIN, divides annual rate evenly across periods per year.
 */
export function getPeriodicInterestRate(
  annualRatePct: number,
  rateType: 'TAE' | 'TIN',
  frequency: CashPayoutFrequency,
): number {
  const r = Math.max(0, annualRatePct) / 100;
  const periods = frequency === 'monthly' ? 12 : frequency === 'quarterly' ? 4 : 1;
  if (r === 0) return 0;
  if (rateType === 'TAE') {
    return Math.pow(1 + r, 1 / periods) - 1;
  }
  return r / periods;
}

export function getEffectiveAnnualCashInterestGross(holding: Holding): number {
  if (holding.category !== 'cash') return 0;
  const balance = Math.max(0, holding.quantity);
  const cap = holding.remuneratedCap && holding.remuneratedCap > 0 ? holding.remuneratedCap : Infinity;
  const remuneratedBalance = Math.min(balance, cap);
  const ratePct = Math.max(0, holding.annualRatePct ?? 0);
  const rateType = holding.rateType ?? 'TAE';
  const frequency = holding.payoutFrequency ?? 'monthly';
  const periods = frequency === 'monthly' ? 12 : frequency === 'quarterly' ? 4 : 1;
  const periodicRate = getPeriodicInterestRate(ratePct, rateType, frequency);
  return remuneratedBalance * periodicRate * periods;
}

export function clampDayInMonth(year: number, monthIndex0: number, targetDay: number): number {
  const lastDay = new Date(year, monthIndex0 + 1, 0).getDate();
  return Math.max(1, Math.min(lastDay, Math.round(targetDay)));
}

export function projectCashInterestEvents(
  holding: Holding,
  defaultIrpfPct: number,
  fromDate = new Date(),
  months = 12,
): IncomeEvent[] {
  if (holding.category !== 'cash') return [];
  const balance = Math.max(0, holding.quantity);
  const cap = holding.remuneratedCap && holding.remuneratedCap > 0 ? holding.remuneratedCap : Infinity;
  const remuneratedBalance = Math.min(balance, cap);
  const ratePct = Math.max(0, holding.annualRatePct ?? 0);
  if (remuneratedBalance <= 0 || ratePct <= 0) return [];

  const rateType = holding.rateType ?? 'TAE';
  const frequency = holding.payoutFrequency ?? 'monthly';
  const payoutDay = holding.payoutDay ?? 1;
  const irpfPct = holding.cashWithholdingPct ?? defaultIrpfPct;

  const periodicRate = getPeriodicInterestRate(ratePct, rateType, frequency);
  const grossPerPayout = remuneratedBalance * periodicRate;
  const tax = calculateDividendTax(grossPerPayout, 0, irpfPct);

  const stepMonths = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;
  const startYear = fromDate.getFullYear();
  const startMonth = fromDate.getMonth();
  const startDay = fromDate.getDate();

  const events: IncomeEvent[] = [];
  const endDate = new Date(startYear, startMonth + months, startDay);

  let offset = 0;
  while (offset <= months + 1) {
    const targetMonthAbs = startMonth + offset;
    const y = startYear + Math.floor(targetMonthAbs / 12);
    const m = targetMonthAbs % 12;
    const d = clampDayInMonth(y, m, payoutDay);
    const eventDate = new Date(y, m, d);

    if (eventDate >= new Date(startYear, startMonth, startDay) && eventDate < endDate) {
      const iso = toIsoDate(eventDate);
      events.push({
        id: `${holding.id}-int-${iso}`,
        holdingId: holding.id,
        holdingName: holding.name,
        symbol: holding.symbol,
        category: 'cash',
        type: 'interest',
        eventKind: 'payout',
        date: iso,
        grossEur: tax.grossEur,
        netEur: tax.netEur,
        withholdingEur: 0,
        irpfEur: tax.irpfEur,
      });
    }

    offset += stepMonths;
  }

  return events;
}

export function inferDividendMonths(
  frequency: PayoutFrequency,
  anchorDate: Date,
): number[] {
  const anchorMonth = anchorDate.getMonth();
  switch (frequency) {
    case 'monthly':
      return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    case 'quarterly':
      return [0, 3, 6, 9].map((o) => (anchorMonth + o) % 12).sort((a, b) => a - b);
    case 'semiannual':
      return [0, 6].map((o) => (anchorMonth + o) % 12).sort((a, b) => a - b);
    case 'annual':
    case 'irregular':
    default:
      return [anchorMonth];
  }
}

function payoutsPerYear(frequency: PayoutFrequency): number {
  switch (frequency) {
    case 'monthly':
      return 12;
    case 'quarterly':
      return 4;
    case 'semiannual':
      return 2;
    case 'annual':
    case 'irregular':
    default:
      return 1;
  }
}

export function getEffectiveDividendInfo(
  holding: Holding,
  quote: QuoteData | undefined,
): {
  annualPerShareNative: number;
  frequency: PayoutFrequency;
  nextExDate?: string;
  nextPayDate?: string;
  lastExDate?: string;
} | null {
  if (holding.category !== 'stock_etf' && !(holding.category === 'metal' && holding.metalType === 'etc')) {
    return null;
  }
  if (holding.dividendOverride && holding.dividendOverride.annualPerShare > 0) {
    return {
      annualPerShareNative: holding.dividendOverride.annualPerShare,
      frequency: holding.dividendOverride.frequency,
      nextExDate: holding.dividendOverride.nextExDate,
      nextPayDate: holding.dividendOverride.nextPayDate,
    };
  }
  if (quote?.dividend && quote.dividend.annualPerShare > 0) {
    return {
      annualPerShareNative: quote.dividend.annualPerShare,
      frequency: quote.dividend.frequency,
      lastExDate: quote.dividend.lastExDate,
      nextExDate: quote.dividend.nextExDate,
      nextPayDate: quote.dividend.nextPayDate,
    };
  }
  return null;
}

export function projectDividendEvents(
  holding: Holding,
  quote: QuoteData | undefined,
  fxRates: FxRates,
  defaultIrpfPct: number,
  fromDate = new Date(),
  months = 12,
): IncomeEvent[] {
  const info = getEffectiveDividendInfo(holding, quote);
  if (!info || holding.quantity <= 0) return [];

  const assetCurrency = quote?.currency ?? holding.currency;
  const annualGrossEur = convertToEur(info.annualPerShareNative * holding.quantity, assetCurrency, fxRates);
  if (annualGrossEur <= 0) return [];

  const count = payoutsPerYear(info.frequency);
  const grossPerPayoutEur = annualGrossEur / count;
  const withholdingPct = holding.withholdingTaxPct ?? 0;
  const tax = calculateDividendTax(grossPerPayoutEur, withholdingPct, defaultIrpfPct);

  const anchorEx = parseIsoDate(info.nextExDate ?? info.lastExDate ?? '') ?? fromDate;
  const anchorPay =
    parseIsoDate(info.nextPayDate ?? '') ??
    new Date(anchorEx.getFullYear(), anchorEx.getMonth(), anchorEx.getDate() + 14);

  const payMonths = inferDividendMonths(info.frequency, anchorPay);
  const exMonths = inferDividendMonths(info.frequency, anchorEx);

  const startDate = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const endDate = new Date(fromDate.getFullYear(), fromDate.getMonth() + months, fromDate.getDate());

  const events: IncomeEvent[] = [];

  for (let i = 0; i <= months; i += 1) {
    const absM = fromDate.getMonth() + i;
    const y = fromDate.getFullYear() + Math.floor(absM / 12);
    const m = absM % 12;

    if (exMonths.includes(m)) {
      const dEx = clampDayInMonth(y, m, anchorEx.getDate());
      const dtEx = new Date(y, m, dEx);
      if (dtEx >= startDate && dtEx < endDate) {
        const iso = toIsoDate(dtEx);
        events.push({
          id: `${holding.id}-ex-${iso}`,
          holdingId: holding.id,
          holdingName: holding.name,
          symbol: holding.symbol,
          category: holding.category,
          type: 'dividend',
          eventKind: 'ex_dividend',
          date: iso,
          grossEur: tax.grossEur,
          netEur: tax.netEur,
          withholdingEur: tax.withholdingEur,
          irpfEur: tax.irpfEur,
        });
      }
    }

    if (payMonths.includes(m)) {
      const dPay = clampDayInMonth(y, m, anchorPay.getDate());
      const dtPay = new Date(y, m, dPay);
      if (dtPay >= startDate && dtPay < endDate) {
        const iso = toIsoDate(dtPay);
        events.push({
          id: `${holding.id}-pay-${iso}`,
          holdingId: holding.id,
          holdingName: holding.name,
          symbol: holding.symbol,
          category: holding.category,
          type: 'dividend',
          eventKind: 'payout',
          date: iso,
          grossEur: tax.grossEur,
          netEur: tax.netEur,
          withholdingEur: tax.withholdingEur,
          irpfEur: tax.irpfEur,
        });
      }
    }
  }

  return events;
}

export function valuateHolding(
  holding: Holding,
  quote: QuoteData | undefined,
  fxRates: FxRates,
  irpfPct = 19,
): HoldingValuation {
  if (holding.category === 'cash') {
    const balanceEur = convertToEur(holding.quantity, holding.currency || 'EUR', fxRates);
    const annualGrossEur = getEffectiveAnnualCashInterestGross(holding);
    const cashIrpf = holding.cashWithholdingPct ?? irpfPct;
    const tax = calculateDividendTax(annualGrossEur, 0, cashIrpf);
    const effectiveYieldGross = balanceEur > 0 ? (annualGrossEur / balanceEur) * 100 : 0;

    return {
      holdingId: holding.id,
      valueEur: balanceEur,
      costEur: balanceEur,
      pnlEur: 0,
      pnlPct: 0,
      dailyChangeEur: 0,
      dailyChangePct: 0,
      unitPriceEur: 1,
      unitPriceNative: 1,
      currency: holding.currency || 'EUR',
      source: 'Cálculo local',
      marketStatus: 'live',
      updatedAt: holding.updatedAt,
      dividendAnnualGrossEur: 0,
      dividendAnnualNetEur: 0,
      interestAnnualGrossEur: tax.grossEur,
      interestAnnualNetEur: tax.netEur,
      dividendYieldPct: effectiveYieldGross,
      yieldOnCostPct: effectiveYieldGross,
    };
  }

  const useManual = Boolean(holding.useManualPrice && typeof holding.manualPrice === 'number' && holding.manualPrice > 0);
  const effectiveCurrency = useManual
    ? holding.currency
    : quote?.currency ?? holding.currency;

  let unitPriceNative = useManual
    ? (holding.manualPrice as number)
    : quote?.price && quote.price > 0
      ? quote.price
      : typeof holding.manualPrice === 'number' && holding.manualPrice > 0
        ? holding.manualPrice
        : holding.avgBuyPrice;

  const isPhysicalMetal = holding.category === 'metal' && (holding.metalType ?? 'physical') === 'physical';
  let valueEur = 0;
  let costEur = 0;
  let unitPriceEur = 0;
  let dailyChangeEur = 0;
  let dailyChangePct = 0;

  if (isPhysicalMetal) {
    const pureOz = physicalMetalToPureTroyOz(
      holding.quantity,
      holding.unit ?? 'grams',
      holding.purity ?? 999.9,
    );
    const spotPerOzEur = convertToEur(unitPriceNative, effectiveCurrency, fxRates);
    const prevSpotPerOzEur =
      !useManual && quote?.previousClose && quote.previousClose > 0
        ? convertToEur(quote.previousClose, effectiveCurrency, fxRates)
        : spotPerOzEur;

    valueEur = pureOz * spotPerOzEur;
    const prevValueEur = pureOz * prevSpotPerOzEur;
    dailyChangeEur = valueEur - prevValueEur;
    dailyChangePct = prevValueEur > 0 ? (dailyChangeEur / prevValueEur) * 100 : 0;

    // For physical metal, `avgBuyPrice` is stored per holding unit (`grams` or `troy_oz`) in `holding.currency`
    costEur = convertToEur(holding.quantity * holding.avgBuyPrice, holding.currency, fxRates);
    unitPriceEur = holding.quantity > 0 ? valueEur / holding.quantity : 0;
  } else {
    unitPriceEur = convertToEur(unitPriceNative, effectiveCurrency, fxRates);
    valueEur = holding.quantity * unitPriceEur;
    costEur = convertToEur(holding.quantity * holding.avgBuyPrice, holding.currency, fxRates);

    if (!useManual && quote?.previousClose && quote.previousClose > 0) {
      const prevEur = convertToEur(quote.previousClose, effectiveCurrency, fxRates);
      const prevValueEur = holding.quantity * prevEur;
      dailyChangeEur = valueEur - prevValueEur;
      dailyChangePct = prevValueEur > 0 ? (dailyChangeEur / prevValueEur) * 100 : 0;
    } else if (!useManual && quote?.changePct24h) {
      dailyChangePct = quote.changePct24h;
      const denom = 1 + dailyChangePct / 100;
      const prevValueEur = denom > 0 ? valueEur / denom : valueEur;
      dailyChangeEur = valueEur - prevValueEur;
    }
  }

  const pnlEur = valueEur - costEur;
  const pnlPct = costEur > 0 ? (pnlEur / costEur) * 100 : 0;

  // Dividend metrics
  const divInfo = getEffectiveDividendInfo(holding, quote);
  const dividendAnnualGrossEur = divInfo
    ? convertToEur(divInfo.annualPerShareNative * holding.quantity, effectiveCurrency, fxRates)
    : 0;
  const divTax = calculateDividendTax(
    dividendAnnualGrossEur,
    holding.withholdingTaxPct ?? 0,
    irpfPct,
  );
  const dividendYieldPct = valueEur > 0 ? (dividendAnnualGrossEur / valueEur) * 100 : 0;
  const yieldOnCostPct = costEur > 0 ? (dividendAnnualGrossEur / costEur) * 100 : 0;

  const marketStatus = useManual
    ? 'manual'
    : quote?.marketStatus ?? (holding.manualPrice ? 'manual' : 'error');
  const source = useManual
    ? 'Manual'
    : quote?.source ?? (holding.manualPrice ? 'Respaldo manual' : 'Sin conexión');

  return {
    holdingId: holding.id,
    valueEur,
    costEur,
    pnlEur,
    pnlPct,
    dailyChangeEur,
    dailyChangePct,
    unitPriceEur,
    unitPriceNative,
    currency: effectiveCurrency,
    source,
    marketStatus,
    updatedAt: quote?.updatedAt ?? holding.updatedAt,
    dividendAnnualGrossEur: divTax.grossEur,
    dividendAnnualNetEur: divTax.netEur,
    interestAnnualGrossEur: 0,
    interestAnnualNetEur: 0,
    dividendYieldPct,
    yieldOnCostPct,
  };
}

export function buildIncomeSummary(
  holdings: Holding[],
  quotes: Record<string, QuoteData>,
  fxRates: FxRates,
  irpfPct: number,
  filter: 'all' | 'dividend' | 'interest' = 'all',
  fromDate = new Date(),
): IncomeSummary {
  const monthBuckets: MonthlyIncomePoint[] = [];
  const bucketMap = new Map<string, MonthlyIncomePoint>();

  for (let i = 0; i < 12; i += 1) {
    const absM = fromDate.getMonth() + i;
    const y = fromDate.getFullYear() + Math.floor(absM / 12);
    const m = absM % 12;
    const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
    const point: MonthlyIncomePoint = {
      monthKey,
      label: MONTH_LABELS_ES[m],
      dividendsGross: 0,
      dividendsNet: 0,
      interestGross: 0,
      interestNet: 0,
      totalGross: 0,
      totalNet: 0,
    };
    monthBuckets.push(point);
    bucketMap.set(monthKey, point);
  }

  let investmentsValueEur = 0;
  let investmentsCostEur = 0;
  let cashValueEur = 0;
  let annualDividendsGross = 0;
  let annualDividendsNet = 0;
  let annualInterestGross = 0;
  let annualInterestNet = 0;
  const allEvents: IncomeEvent[] = [];

  for (const holding of holdings) {
    const quote = quotes[holding.id] ?? quotes[holding.symbol];
    const val = valuateHolding(holding, quote, fxRates, irpfPct);

    if (holding.category === 'cash') {
      cashValueEur += val.valueEur;
      annualInterestGross += val.interestAnnualGrossEur;
      annualInterestNet += val.interestAnnualNetEur;
      if (filter === 'all' || filter === 'interest') {
        const events = projectCashInterestEvents(holding, irpfPct, fromDate, 12);
        for (const ev of events) {
          allEvents.push(ev);
          const mk = ev.date.slice(0, 7);
          const bucket = bucketMap.get(mk);
          if (bucket) {
            bucket.interestGross += ev.grossEur;
            bucket.interestNet += ev.netEur;
            bucket.totalGross += ev.grossEur;
            bucket.totalNet += ev.netEur;
          }
        }
      }
    } else {
      investmentsValueEur += val.valueEur;
      investmentsCostEur += val.costEur;
      annualDividendsGross += val.dividendAnnualGrossEur;
      annualDividendsNet += val.dividendAnnualNetEur;
      if (filter === 'all' || filter === 'dividend') {
        const events = projectDividendEvents(holding, quote, fxRates, irpfPct, fromDate, 12);
        for (const ev of events) {
          allEvents.push(ev);
          if (ev.eventKind === 'payout') {
            const mk = ev.date.slice(0, 7);
            const bucket = bucketMap.get(mk);
            if (bucket) {
              bucket.dividendsGross += ev.grossEur;
              bucket.dividendsNet += ev.netEur;
              bucket.totalGross += ev.grossEur;
              bucket.totalNet += ev.netEur;
            }
          }
        }
      }
    }
  }

  allEvents.sort((a, b) => a.date.localeCompare(b.date));

  const filteredAnnualGross =
    filter === 'dividend'
      ? annualDividendsGross
      : filter === 'interest'
        ? annualInterestGross
        : annualDividendsGross + annualInterestGross;
  const filteredAnnualNet =
    filter === 'dividend'
      ? annualDividendsNet
      : filter === 'interest'
        ? annualInterestNet
        : annualDividendsNet + annualInterestNet;

  const yieldBaseValue =
    filter === 'dividend'
      ? investmentsValueEur
      : filter === 'interest'
        ? cashValueEur
        : investmentsValueEur + cashValueEur;
  const yieldBaseCost =
    filter === 'dividend'
      ? investmentsCostEur
      : filter === 'interest'
        ? cashValueEur
        : investmentsCostEur + cashValueEur;

  return {
    monthly: monthBuckets,
    upcomingEvents: allEvents,
    annualDividendsGross,
    annualDividendsNet,
    annualInterestGross,
    annualInterestNet,
    annualTotalGross: filteredAnnualGross,
    annualTotalNet: filteredAnnualNet,
    monthlyAvgGross: filteredAnnualGross / 12,
    monthlyAvgNet: filteredAnnualNet / 12,
    dailyAvgGross: filteredAnnualGross / 365,
    dailyAvgNet: filteredAnnualNet / 365,
    portfolioYieldGrossPct: yieldBaseValue > 0 ? (filteredAnnualGross / yieldBaseValue) * 100 : 0,
    portfolioYieldNetPct: yieldBaseValue > 0 ? (filteredAnnualNet / yieldBaseValue) * 100 : 0,
    portfolioYocGrossPct: yieldBaseCost > 0 ? (filteredAnnualGross / yieldBaseCost) * 100 : 0,
    portfolioYocNetPct: yieldBaseCost > 0 ? (filteredAnnualNet / yieldBaseCost) * 100 : 0,
  };
}

/**
 * Applies a buy, sell, or contribution transaction to a holding, updating
 * quantity and weighted average purchase price accurately.
 */
export function applyTransactionToHolding(holding: Holding, tx: Transaction): Holding {
  const now = new Date().toISOString();
  const fees = tx.fees ?? 0;

  if (holding.category === 'cash') {
    const delta = tx.type === 'sell' ? -tx.quantity : tx.quantity;
    const nextQty = Math.max(0, Math.round((holding.quantity + delta) * 100) / 100);
    return {
      ...holding,
      quantity: nextQty,
      avgBuyPrice: 1,
      updatedAt: now,
    };
  }

  if (tx.type === 'buy' || tx.type === 'contribution') {
    const oldQty = Math.max(0, holding.quantity);
    const addQty = Math.max(0, tx.quantity);
    const newQty = oldQty + addQty;
    if (newQty <= 0) return { ...holding, updatedAt: now };
    const oldCost = oldQty * holding.avgBuyPrice;
    const addCost = addQty * tx.pricePerUnit + fees;
    const newAvg = (oldCost + addCost) / newQty;
    return {
      ...holding,
      quantity: newQty,
      avgBuyPrice: newAvg,
      updatedAt: now,
    };
  }

  // sell: reduces quantity, preserves average buy price of remaining units
  const remaining = Math.max(0, holding.quantity - Math.max(0, tx.quantity));
  return {
    ...holding,
    quantity: remaining,
    updatedAt: now,
  };
}

export function processDueCashInterest(
  holdings: Holding[],
  existingTransactions: Transaction[],
  defaultIrpfPct: number,
  asOfDate = new Date(),
): { updatedHoldings: Holding[]; newTransactions: Transaction[]; creditedCount: number } {
  const asOfIso = toIsoDate(asOfDate);
  const existingIds = new Set(existingTransactions.map((t) => t.id));
  const newTransactions: Transaction[] = [];
  let creditedCount = 0;
  const nowIso = asOfDate.toISOString();

  const updatedHoldings = holdings.map((holding) => {
    if (holding.category !== 'cash') return holding;
    if (holding.autoCreditInterest === false) return holding;
    const ratePct = Math.max(0, holding.annualRatePct ?? 0);
    if (ratePct <= 0 || holding.quantity <= 0) return holding;

    const anchorIso =
      holding.lastInterestCreditedDate ??
      (holding.createdAt ? holding.createdAt.slice(0, 10) : asOfIso);

    if (anchorIso >= asOfIso) return holding;

    const anchorDate = parseIsoDate(anchorIso);
    if (!anchorDate) return holding;

    const frequency = holding.payoutFrequency ?? 'monthly';
    const payoutDay = holding.payoutDay ?? 1;
    const rateType = holding.rateType ?? 'TAE';
    const cap = holding.remuneratedCap && holding.remuneratedCap > 0 ? holding.remuneratedCap : Infinity;
    const irpfPct = holding.cashWithholdingPct ?? defaultIrpfPct;
    const creditNet = holding.creditInterestNet !== false;
    const stepMonths = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;

    const periodicRate = getPeriodicInterestRate(ratePct, rateType, frequency);

    let runningBalance = holding.quantity;
    let lastCredited = anchorIso;
    let holdingChanged = false;

    const startMonthAbs = anchorDate.getFullYear() * 12 + anchorDate.getMonth();
    const endMonthAbs = asOfDate.getFullYear() * 12 + asOfDate.getMonth();

    // Walk forward month-by-month aligned to payoutDay & frequency
    let monthAbs = startMonthAbs;
    let firstAligned = false;
    let guard = 0;

    while (monthAbs <= endMonthAbs && guard < 240) {
      guard += 1;
      const y = Math.floor(monthAbs / 12);
      const m = monthAbs % 12;
      const d = clampDayInMonth(y, m, payoutDay);
      const payoutDate = new Date(y, m, d);
      const payoutIso = toIsoDate(payoutDate);

      if (payoutIso <= anchorIso) {
        monthAbs += 1;
        continue;
      }

      if (!firstAligned) {
        firstAligned = true;
      }

      if (payoutIso > asOfIso) break;

      const txId = `auto-int-${holding.id}-${payoutIso}`;
      if (!existingIds.has(txId)) {
        const remuneratedBalance = Math.min(runningBalance, cap);
        const gross = remuneratedBalance * periodicRate;
        const tax = calculateDividendTax(gross, 0, irpfPct);
        const creditAmount = Math.round((creditNet ? tax.netEur : tax.grossEur) * 100) / 100;

        if (creditAmount > 0) {
          runningBalance = Math.round((runningBalance + creditAmount) * 100) / 100;
          existingIds.add(txId);
          newTransactions.push({
            id: txId,
            holdingId: holding.id,
            type: 'interest',
            date: payoutIso,
            quantity: creditAmount,
            pricePerUnit: 1,
            currency: holding.currency || 'EUR',
            notes: `Abono automático ${creditNet ? 'neto' : 'bruto'} (${ratePct}% ${rateType})`,
            createdAt: nowIso,
          });
          creditedCount += 1;
        }
      }

      lastCredited = payoutIso;
      holdingChanged = true;
      monthAbs += stepMonths;
    }

    if (!holdingChanged) return holding;
    return {
      ...holding,
      quantity: runningBalance,
      avgBuyPrice: 1,
      lastInterestCreditedDate: lastCredited,
      updatedAt: nowIso,
    };
  });

  return { updatedHoldings, newTransactions, creditedCount };
}

export function computeAllocationByCategory(
  valuations: Array<{ category: AssetCategory; valueEur: number }>,
): Array<{ category: AssetCategory; valueEur: number; pct: number }> {
  const totals: Record<AssetCategory, number> = {
    stock_etf: 0,
    fund: 0,
    crypto: 0,
    metal: 0,
    cash: 0,
  };

  let grandTotal = 0;
  for (const v of valuations) {
    totals[v.category] += Math.max(0, v.valueEur);
    grandTotal += Math.max(0, v.valueEur);
  }

  return (Object.keys(totals) as AssetCategory[])
    .filter((cat) => totals[cat] > 0)
    .map((category) => ({
      category,
      valueEur: totals[category],
      pct: grandTotal > 0 ? (totals[category] / grandTotal) * 100 : 0,
    }))
    .sort((a, b) => b.valueEur - a.valueEur);
}
