import { describe, expect, it } from 'vitest';
import {
  GRAMS_PER_TROY_OZ,
  applyTransactionToHolding,
  buildIncomeSummary,
  calculateDividendTax,
  clampDayInMonth,
  convertToEur,
  processDueCashInterest,
  projectCashInterestEvents,
  valuateHolding,
} from '../finance.ts';
import { inferDefaultWithholding, normalizeSymbol } from '../symbolNormalizer.ts';
import { generatePortfolioCode, isValidPortfolioCode } from '../portfolioCode.ts';
import type { FxRates, Holding, QuoteData, Transaction } from '../../types/portfolio.ts';

const fxRates: FxRates = {
  EUR: 1,
  USD: 1.1,
  GBP: 0.85,
  GBX: 85,
};

describe('symbolNormalizer', () => {
  it('normalizes user fund and ETF identifiers', () => {
    const sp500 = normalizeSymbol('IE00BYX5MX67.FUND', 'fund');
    expect(sp500.isin).toBe('IE00BYX5MX67');
    expect(sp500.morningstarId).toBe('0P0001CLDM');
    expect(sp500.yahooCandidates).toContain('0P0001CLDM.F');
    expect(sp500.ftCandidates).toContain('IE00BYX5MX67:EUR');

    const myInvestor = normalizeSymbol('0P0001LIG7.MC', 'fund');
    expect(myInvestor.morningstarId).toBe('0P0001LIG7');
    expect(myInvestor.yahooCandidates).toContain('0P0001LIG7.MC');
    expect(myInvestor.yahooCandidates).toContain('0P0001LIG7.F');

    const em = normalizeSymbol('IE00BYX5M476.FUND', 'fund');
    expect(em.isin).toBe('IE00BYX5M476');
    expect(em.morningstarId).toBe('0P0001CJGK');

    const urnu = normalizeSymbol('URNU.XETRA', 'stock_etf');
    expect(urnu.clean).toBe('URNU.DE');
    expect(urnu.yahooCandidates).toEqual(['URNU.DE']);
    expect(urnu.isin).toBe('IE000NDWFGA5');
  });

  it('infers default withholding rates accurately', () => {
    expect(inferDefaultWithholding('O', 'US7561091049', 'NYSE')).toBe(15);
    expect(inferDefaultWithholding('URNU.DE', 'IE000NDWFGA5', 'XETRA')).toBe(0);
    expect(inferDefaultWithholding('IBE.MC', 'ES0144580Y14', 'BME')).toBe(0);
    expect(inferDefaultWithholding('SAP.DE', 'DE0007164600', 'XETRA')).toBe(26.375);
  });
});

describe('finance valuation', () => {
  it('converts USD and GBX to EUR correctly', () => {
    expect(convertToEur(110, 'USD', fxRates)).toBeCloseTo(100, 4);
    expect(convertToEur(850, 'GBX', fxRates)).toBeCloseTo(10, 4);
    expect(convertToEur(50, 'EUR', fxRates)).toBe(50);
  });

  it('valuates physical gold in grams with purity 999.9 and 750', () => {
    const gold999: Holding = {
      id: 'g1',
      category: 'metal',
      name: 'Oro',
      symbol: 'XAU',
      metalType: 'physical',
      metalCode: 'XAU',
      unit: 'grams',
      purity: 1000,
      currency: 'EUR',
      quantity: GRAMS_PER_TROY_OZ,
      avgBuyPrice: 60,
      createdAt: '',
      updatedAt: '',
    };
    const quote: QuoteData = {
      symbol: 'XAU',
      resolvedSymbol: 'GC=F',
      price: 2200, // USD/oz -> 2000 EUR/oz with USD=1.1
      previousClose: 2200,
      changePct24h: 0,
      currency: 'USD',
      source: 'Yahoo Finance',
      marketStatus: 'live',
      updatedAt: '',
    };
    const valFull = valuateHolding(gold999, quote, fxRates, 19);
    expect(valFull.valueEur).toBeCloseTo(2000, 2);

    const gold750: Holding = { ...gold999, purity: 750 };
    const val750 = valuateHolding(gold750, quote, fxRates, 19);
    expect(val750.valueEur).toBeCloseTo(1500, 2);
  });

  it('handles crypto decimals and manual fallback price override', () => {
    const btc: Holding = {
      id: 'btc',
      category: 'crypto',
      name: 'Bitcoin',
      symbol: 'BTC',
      currency: 'EUR',
      quantity: 0.25,
      avgBuyPrice: 60000,
      createdAt: '',
      updatedAt: '',
    };
    const quote: QuoteData = {
      symbol: 'BTC',
      resolvedSymbol: 'BTCEUR',
      price: 80000,
      previousClose: 76000,
      changePct24h: 5.26,
      currency: 'EUR',
      source: 'Binance',
      marketStatus: 'live',
      updatedAt: '',
    };
    const val = valuateHolding(btc, quote, fxRates, 19);
    expect(val.valueEur).toBeCloseTo(20000, 2);
    expect(val.costEur).toBeCloseTo(15000, 2);
    expect(val.pnlEur).toBeCloseTo(5000, 2);

    const manual = valuateHolding({ ...btc, useManualPrice: true, manualPrice: 70000 }, quote, fxRates, 19);
    expect(manual.valueEur).toBeCloseTo(17500, 2);
    expect(manual.marketStatus).toBe('manual');
  });
});

describe('taxation and cash interest projections', () => {
  it('computes Spanish IRPF + foreign withholding accurately', () => {
    const usDiv = calculateDividendTax(100, 15, 19);
    expect(usDiv.withholdingEur).toBeCloseTo(15, 4);
    expect(usDiv.irpfEur).toBeCloseTo(16.15, 4);
    expect(usDiv.netEur).toBeCloseTo(68.85, 4);

    const domestic = calculateDividendTax(100, 0, 19);
    expect(domestic.withholdingEur).toBe(0);
    expect(domestic.irpfEur).toBeCloseTo(19, 4);
    expect(domestic.netEur).toBeCloseTo(81, 4);
  });

  it('respects remunerated cap, frequency and February day clamping', () => {
    expect(clampDayInMonth(2026, 1, 31)).toBe(28);
    expect(clampDayInMonth(2024, 1, 31)).toBe(29);

    const cash: Holding = {
      id: 'c1',
      category: 'cash',
      name: 'Remunerada',
      symbol: 'EUR',
      currency: 'EUR',
      quantity: 20000,
      avgBuyPrice: 1,
      rateType: 'TIN',
      annualRatePct: 3.6,
      remuneratedCap: 10000, // Only 10,000 EUR earns interest!
      payoutFrequency: 'monthly',
      payoutDay: 31,
      createdAt: '',
      updatedAt: '',
    };

    const events = projectCashInterestEvents(cash, 19, new Date(2026, 0, 1), 12);
    expect(events.length).toBe(12);
    // 10000 * 0.036 / 12 = 30 EUR gross per month
    expect(events[0].grossEur).toBeCloseTo(30, 4);
    expect(events[0].netEur).toBeCloseTo(24.3, 4);
    expect(events[1].date).toBe('2026-02-28');
  });

  it('builds combined dividend + interest monthly income summary', () => {
    const holdings: Holding[] = [
      {
        id: 'div1',
        category: 'stock_etf',
        name: 'O',
        symbol: 'O',
        currency: 'EUR',
        quantity: 10,
        avgBuyPrice: 50,
        withholdingTaxPct: 15,
        dividendOverride: { annualPerShare: 12, frequency: 'monthly', nextExDate: '2026-01-10', nextPayDate: '2026-01-20' },
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'cash1',
        category: 'cash',
        name: 'Cuenta',
        symbol: 'EUR',
        currency: 'EUR',
        quantity: 12000,
        avgBuyPrice: 1,
        rateType: 'TIN',
        annualRatePct: 2,
        payoutFrequency: 'monthly',
        payoutDay: 1,
        createdAt: '',
        updatedAt: '',
      },
    ];

    const summary = buildIncomeSummary(holdings, {}, fxRates, 19, 'all', new Date(2026, 0, 1));
    expect(summary.annualDividendsGross).toBeCloseTo(120, 2);
    expect(summary.annualInterestGross).toBeCloseTo(240, 2);
    expect(summary.annualTotalGross).toBeCloseTo(360, 2);
    expect(summary.monthly).toHaveLength(12);
  });
});

describe('transactions and portfolio code', () => {
  it('recalculates average buy price on buy/sell/contribution', () => {
    const base: Holding = {
      id: 'h1',
      category: 'stock_etf',
      name: 'ETF',
      symbol: 'VWCE.DE',
      currency: 'EUR',
      quantity: 10,
      avgBuyPrice: 100,
      createdAt: '',
      updatedAt: '',
    };
    const buy: Transaction = {
      id: 't1',
      holdingId: 'h1',
      type: 'buy',
      date: '2026-01-01',
      quantity: 10,
      pricePerUnit: 120,
      fees: 0,
      currency: 'EUR',
      createdAt: '',
    };
    const afterBuy = applyTransactionToHolding(base, buy);
    expect(afterBuy.quantity).toBe(20);
    expect(afterBuy.avgBuyPrice).toBeCloseTo(110, 4);

    const sell: Transaction = { ...buy, id: 't2', type: 'sell', quantity: 5, pricePerUnit: 150 };
    const afterSell = applyTransactionToHolding(afterBuy, sell);
    expect(afterSell.quantity).toBe(15);
    expect(afterSell.avgBuyPrice).toBeCloseTo(110, 4);
  });

  it('generates valid high-entropy portfolio codes', () => {
    const code1 = generatePortfolioCode();
    const code2 = generatePortfolioCode();
    expect(code1).not.toBe(code2);
    expect(isValidPortfolioCode(code1)).toBe(true);
    expect(isValidPortfolioCode('SHORT')).toBe(false);
  });

  it('auto-credits monthly cash interest on day 1 with compounding and strict idempotency', () => {
    const cash: Holding = {
      id: 'cash-auto',
      category: 'cash',
      name: 'Cuenta Remunerada',
      symbol: 'EUR',
      currency: 'EUR',
      quantity: 10000,
      avgBuyPrice: 1,
      rateType: 'TIN',
      annualRatePct: 3.6, // 0.30% monthly -> 30€ gross -> 24.30€ net (19% IRPF)
      payoutFrequency: 'monthly',
      payoutDay: 1,
      autoCreditInterest: true,
      creditInterestNet: true,
      lastInterestCreditedDate: '2026-01-15',
      createdAt: '2026-01-15T10:00:00Z',
      updatedAt: '2026-01-15T10:00:00Z',
    };

    // As of 2026-04-02 -> Feb 1, Mar 1, Apr 1 (3 monthly credits!)
    const firstRun = processDueCashInterest([cash], [], 19, new Date(2026, 3, 2));
    expect(firstRun.creditedCount).toBe(3);
    expect(firstRun.newTransactions.map((t) => t.date)).toEqual([
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
    ]);
    // Month 1: 10000 * 0.003 * 0.81 = 24.30 -> 10024.30
    expect(firstRun.newTransactions[0].quantity).toBeCloseTo(24.3, 2);
    // Month 2: 10024.30 * 0.003 * 0.81 = 24.36 -> 10048.66
    expect(firstRun.newTransactions[1].quantity).toBeCloseTo(24.36, 2);
    // Month 3: 10048.66 * 0.003 * 0.81 = 24.42 -> 10073.08
    expect(firstRun.newTransactions[2].quantity).toBeCloseTo(24.42, 2);
    expect(firstRun.updatedHoldings[0].quantity).toBeCloseTo(10073.08, 2);
    expect(firstRun.updatedHoldings[0].lastInterestCreditedDate).toBe('2026-04-01');

    // Running again on same date MUST be a strict no-op (idempotent)
    const secondRun = processDueCashInterest(
      firstRun.updatedHoldings,
      firstRun.newTransactions,
      19,
      new Date(2026, 3, 2),
    );
    expect(secondRun.creditedCount).toBe(0);
    expect(secondRun.updatedHoldings[0].quantity).toBeCloseTo(10073.08, 2);
  });

  it('respects remuneratedCap and gross mode on monthly cash auto-credit', () => {
    const cash: Holding = {
      id: 'cash-cap',
      category: 'cash',
      name: 'Cuenta Tope',
      symbol: 'EUR',
      currency: 'EUR',
      quantity: 20000,
      avgBuyPrice: 1,
      rateType: 'TIN',
      annualRatePct: 3.6,
      remuneratedCap: 10000,
      payoutFrequency: 'monthly',
      payoutDay: 1,
      autoCreditInterest: true,
      creditInterestNet: false, // gross
      lastInterestCreditedDate: '2026-01-10',
      createdAt: '2026-01-10T00:00:00Z',
      updatedAt: '2026-01-10T00:00:00Z',
    };

    const res = processDueCashInterest([cash], [], 19, new Date(2026, 1, 1));
    expect(res.creditedCount).toBe(1);
    expect(res.newTransactions[0].quantity).toBeCloseTo(30, 2);
    expect(res.updatedHoldings[0].quantity).toBeCloseTo(20030, 2);
  });

  it('overrides global IRPF with per-account cashWithholdingPct (including 0% and 21%)', () => {
    const baseCash: Holding = {
      id: 'cash-custom-tax',
      category: 'cash',
      name: 'Cuenta Impuesto Propio',
      symbol: 'EUR',
      currency: 'EUR',
      quantity: 10000,
      avgBuyPrice: 1,
      rateType: 'TIN',
      annualRatePct: 3.6, // 30 EUR gross/mo, 360 EUR gross/yr
      payoutFrequency: 'monthly',
      payoutDay: 1,
      cashWithholdingPct: 21, // overrides global 19%
      autoCreditInterest: true,
      creditInterestNet: true,
      lastInterestCreditedDate: '2026-01-15',
      createdAt: '2026-01-15T00:00:00Z',
      updatedAt: '2026-01-15T00:00:00Z',
    };

    const val21 = valuateHolding(baseCash, undefined, fxRates, 19);
    expect(val21.interestAnnualGrossEur).toBeCloseTo(360, 2);
    expect(val21.interestAnnualNetEur).toBeCloseTo(360 * 0.79, 2);

    const credit21 = processDueCashInterest([baseCash], [], 19, new Date(2026, 1, 1));
    expect(credit21.creditedCount).toBe(1);
    expect(credit21.newTransactions[0].quantity).toBeCloseTo(30 * 0.79, 2);

    const taxFreeCash: Holding = { ...baseCash, id: 'cash-tax-free', cashWithholdingPct: 0 };
    const val0 = valuateHolding(taxFreeCash, undefined, fxRates, 19);
    expect(val0.interestAnnualNetEur).toBeCloseTo(360, 2);

    const credit0 = processDueCashInterest([taxFreeCash], [], 19, new Date(2026, 1, 1));
    expect(credit0.newTransactions[0].quantity).toBeCloseTo(30, 2);
  });
});
