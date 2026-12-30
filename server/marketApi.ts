import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ApiHealthResponse,
  AssetCategory,
  DividendData,
  DividendEventRecord,
  FxRates,
  MetalCode,
  PayoutFrequency,
  ProviderHealth,
  QuoteData,
  SearchResultItem,
  TimeRange,
} from '../src/types/portfolio.ts';
import {
  COMMON_CRYPTO_COINGECKO_IDS,
  KNOWN_FUNDS,
  METAL_YAHOO_SYMBOLS,
  findKnownFund,
  isMetalCode,
  normalizeCryptoBaseSymbol,
  normalizeSymbol,
} from '../src/lib/symbolNormalizer.ts';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TTL_CONTINUOUS_MS = 55_000;
const TTL_FX_MS = 55_000;
const TTL_FUND_MS = 12 * 60 * 60 * 1000;
const TTL_SEARCH_MS = 10 * 60 * 1000;
const TTL_HISTORY_INTRADAY_MS = 5 * 60 * 1000;
const TTL_HISTORY_DAILY_MS = 60 * 60 * 1000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  storedAt: string;
}

const cache = new Map<string, CacheEntry<unknown>>();
const staleCache = new Map<string, { value: unknown; storedAt: string }>();

interface TelemetryAccumulator {
  provider: string;
  ok: boolean;
  lastSuccess?: string;
  lastError?: string;
  errorMessage?: string;
  totalLatencyMs: number;
  requests: number;
  failures: number;
}

const PROVIDERS = ['Yahoo Finance', 'Binance', 'CoinGecko', 'FT Markets', 'Frankfurter'] as const;
const telemetry = new Map<string, TelemetryAccumulator>();

function ensureTelemetry(provider: string): TelemetryAccumulator {
  let acc = telemetry.get(provider);
  if (!acc) {
    acc = {
      provider,
      ok: true,
      totalLatencyMs: 0,
      requests: 0,
      failures: 0,
    };
    telemetry.set(provider, acc);
  }
  return acc;
}

for (const p of PROVIDERS) {
  ensureTelemetry(p);
}

async function trackedFetch(
  provider: string,
  url: string,
  init?: RequestInit,
  timeoutMs = 8000,
): Promise<Response> {
  const acc = ensureTelemetry(provider);
  const start = Date.now();
  acc.requests += 1;

  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const elapsed = Date.now() - start;
    acc.totalLatencyMs += elapsed;

    if (!res.ok) {
      acc.failures += 1;
      acc.ok = false;
      acc.lastError = new Date().toISOString();
      acc.errorMessage = `HTTP ${res.status}`;
      throw new Error(`${provider} HTTP ${res.status} for ${url}`);
    }

    acc.ok = true;
    acc.lastSuccess = new Date().toISOString();
    acc.errorMessage = undefined;
    return res;
  } catch (err) {
    const elapsed = Date.now() - start;
    acc.totalLatencyMs += elapsed;
    acc.failures += 1;
    acc.ok = false;
    acc.lastError = new Date().toISOString();
    acc.errorMessage = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

function getCached<T>(key: string): { value: T; storedAt: string } | null {
  const entry = cache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return { value: entry.value as T, storedAt: entry.storedAt };
  }
  return null;
}

function getStale<T>(key: string): { value: T; storedAt: string } | null {
  const entry = staleCache.get(key);
  return entry ? { value: entry.value as T, storedAt: entry.storedAt } : null;
}

function setCached<T>(key: string, value: T, ttlMs: number): void {
  const storedAt = new Date().toISOString();
  cache.set(key, { value, expiresAt: Date.now() + ttlMs, storedAt });
  staleCache.set(key, { value, storedAt });
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        shortName?: string;
        longName?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketTime?: number;
        instrumentType?: string;
        exchangeName?: string;
        currentTradingPeriod?: {
          regular?: { start?: number; end?: number };
        };
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{ close?: Array<number | null> }>;
      };
      events?: {
        dividends?: Record<string, { amount: number; date: number }>;
      };
    }>;
    error?: { code?: string; description?: string };
  };
}

function toIsoFromUnix(sec?: number): string | undefined {
  if (!sec || !Number.isFinite(sec)) return undefined;
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function inferFrequencyFromCount(countInYear: number): PayoutFrequency {
  if (countInYear >= 10) return 'monthly';
  if (countInYear >= 3 && countInYear <= 5) return 'quarterly';
  if (countInYear === 2) return 'semiannual';
  if (countInYear === 1) return 'annual';
  return 'irregular';
}

function estimateNextDate(lastIso: string, frequency: PayoutFrequency): string | undefined {
  const d = new Date(`${lastIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  const now = new Date();
  const monthsStep =
    frequency === 'monthly'
      ? 1
      : frequency === 'quarterly'
        ? 3
        : frequency === 'semiannual'
          ? 6
          : 12;

  let next = new Date(d.getTime());
  let guard = 0;
  while (next < now && guard < 24) {
    next.setUTCMonth(next.getUTCMonth() + monthsStep);
    guard += 1;
  }
  return next.toISOString().slice(0, 10);
}

function extractDividendData(
  divMap: Record<string, { amount: number; date: number }> | undefined,
  currentPrice: number,
): DividendData | undefined {
  if (!divMap) return undefined;
  const entries = Object.values(divMap)
    .filter((d) => Number.isFinite(d.amount) && d.amount > 0 && Number.isFinite(d.date))
    .sort((a, b) => a.date - b.date);

  if (entries.length === 0) return undefined;

  const oneYearAgoSec = Math.floor(Date.now() / 1000) - 370 * 86400;
  const ttmEntries = entries.filter((e) => e.date >= oneYearAgoSec);
  const effectiveEntries = ttmEntries.length > 0 ? ttmEntries : entries.slice(-1);

  const annualPerShare = effectiveEntries.reduce((acc, e) => acc + e.amount, 0);
  const frequency = inferFrequencyFromCount(effectiveEntries.length);
  const last = entries[entries.length - 1];
  const lastExDate = toIsoFromUnix(last.date);
  const nextExDate = lastExDate ? estimateNextDate(lastExDate, frequency) : undefined;
  let nextPayDate: string | undefined;
  if (nextExDate) {
    const payDt = new Date(`${nextExDate}T00:00:00Z`);
    payDt.setUTCDate(payDt.getUTCDate() + 14);
    nextPayDate = payDt.toISOString().slice(0, 10);
  }

  const history: DividendEventRecord[] = entries.slice(-12).map((e) => ({
    date: toIsoFromUnix(e.date) ?? '',
    amount: e.amount,
  }));

  return {
    annualPerShare,
    yieldPct: currentPrice > 0 ? (annualPerShare / currentPrice) * 100 : 0,
    frequency,
    lastExDate,
    nextExDate,
    nextPayDate,
    history,
  };
}

function isYahooMarketOpen(meta?: { currentTradingPeriod?: { regular?: { start?: number; end?: number } } }): boolean {
  const reg = meta?.currentTradingPeriod?.regular;
  if (!reg?.start || !reg?.end) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return nowSec >= reg.start && nowSec <= reg.end;
}

async function fetchYahooChart(
  symbol: string,
  range = '1y',
  interval = '1d',
  includeDiv = true,
): Promise<NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[number]> {
  const params = new URLSearchParams({ interval, range });
  if (includeDiv) params.set('events', 'div');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params.toString()}`;
  const res = await trackedFetch('Yahoo Finance', url);
  const data = (await res.json()) as YahooChartResponse;
  const result = data.chart?.result?.[0];
  if (!result || !result.meta) {
    throw new Error(data.chart?.error?.description ?? `Sin datos en Yahoo Finance para ${symbol}`);
  }
  return result;
}

async function fetchYahooSearch(query: string): Promise<Array<{
  symbol: string;
  shortname?: string;
  longname?: string;
  quoteType?: string;
  exchDisp?: string;
  exchange?: string;
}>> {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`;
  const res = await trackedFetch('Yahoo Finance', url);
  const data = (await res.json()) as {
    quotes?: Array<{
      symbol?: string;
      shortname?: string;
      longname?: string;
      quoteType?: string;
      exchDisp?: string;
      exchange?: string;
    }>;
  };
  return (data.quotes ?? []).filter((q): q is {
    symbol: string;
    shortname?: string;
    longname?: string;
    quoteType?: string;
    exchDisp?: string;
    exchange?: string;
  } => Boolean(q.symbol));
}

async function fetchFtFundQuote(ftSymbol: string, originalSymbol: string): Promise<QuoteData> {
  const url = `https://markets.ft.com/data/funds/tearsheet/summary?s=${encodeURIComponent(ftSymbol)}`;
  const res = await trackedFetch('FT Markets', url, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  const html = await res.text();

  // Pattern 1: Price (EUR)</span><span class="mod-ui-data-list__value">123.45</span>
  const priceMatch =
    html.match(/Price\s*\(([A-Z]{3})\)\s*<\/span>\s*<span[^>]*class="[^"]*mod-ui-data-list__value[^"]*"[^>]*>\s*([\d,]+(?:\.\d+)?)/i) ??
    html.match(/<span[^>]*class="[^"]*mod-ui-data-list__label[^"]*"[^>]*>\s*Price\s*\(([A-Z]{3})\).*?<span[^>]*class="[^"]*mod-ui-data-list__value[^"]*"[^>]*>\s*([\d,]+(?:\.\d+)?)/is);

  if (!priceMatch) {
    throw new Error(`No se pudo extraer VL en FT Markets para ${ftSymbol}`);
  }

  const currency = priceMatch[1].toUpperCase();
  const price = Number.parseFloat(priceMatch[2].replace(/,/g, ''));
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`Valor liquidativo inválido en FT Markets para ${ftSymbol}`);
  }

  // Optional daily change parsing: "Today's Change</span><span ...>+0.12 / +0.45%</span>"
  let changePct24h = 0;
  let previousClose = price;
  const changeMatch = html.match(/([+-]?[\d,]+(?:\.\d+)?)\s*\/\s*([+-]?[\d.]+)%/);
  if (changeMatch) {
    const absChange = Number.parseFloat(changeMatch[1].replace(/,/g, ''));
    const pctChange = Number.parseFloat(changeMatch[2]);
    if (Number.isFinite(absChange)) {
      previousClose = price - absChange;
    }
    if (Number.isFinite(pctChange)) {
      changePct24h = pctChange;
    }
  }

  const titleMatch = html.match(/<h1[^>]*class="[^"]*mod-tearsheet-overview__header__name[^"]*"[^>]*>\s*([^<]+)/i);
  const name = titleMatch ? titleMatch[1].trim() : undefined;

  return {
    symbol: originalSymbol,
    resolvedSymbol: ftSymbol,
    price,
    previousClose: previousClose > 0 ? previousClose : price,
    changePct24h,
    currency,
    name,
    source: 'FT Markets',
    marketStatus: 'closed',
    updatedAt: new Date().toISOString(),
    priceDate: new Date().toISOString().slice(0, 10),
  };
}

export async function getFxRates(force = false): Promise<{ rates: FxRates; source: string; updatedAt: string }> {
  const cacheKey = 'fx:EUR';
  if (!force) {
    const hit = getCached<{ rates: FxRates; source: string; updatedAt: string }>(cacheKey);
    if (hit) return hit.value;
  }

  const pairs = ['USD', 'GBP', 'CHF', 'JPY', 'CAD', 'SEK', 'DKK', 'NOK'];
  try {
    const settled = await Promise.allSettled(
      pairs.map(async (curr) => {
        const res = await fetchYahooChart(`EUR${curr}=X`, '5d', '1d', false);
        const price = res.meta?.regularMarketPrice;
        if (!price || !Number.isFinite(price) || price <= 0) {
          throw new Error(`FX inválido EUR${curr}=X`);
        }
        return [curr, price] as const;
      }),
    );

    const rates: FxRates = { EUR: 1 };
    let okCount = 0;
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        rates[item.value[0]] = item.value[1];
        okCount += 1;
      }
    }

    if (rates.GBP) {
      rates.GBX = rates.GBP * 100;
    }

    if (okCount >= 3) {
      const payload = { rates, source: 'Yahoo Finance', updatedAt: new Date().toISOString() };
      setCached(cacheKey, payload, TTL_FX_MS);
      return payload;
    }
    throw new Error('Insuficientes pares FX en Yahoo Finance');
  } catch {
    // Fallback to Frankfurter (ECB daily rates, free & no key)
    try {
      const res = await trackedFetch(
        'Frankfurter',
        'https://api.frankfurter.app/latest?from=EUR&to=USD,GBP,CHF,JPY,CAD,SEK,DKK,NOK',
      );
      const data = (await res.json()) as { rates?: Record<string, number> };
      const rates: FxRates = { EUR: 1, ...(data.rates ?? {}) };
      if (rates.GBP) rates.GBX = rates.GBP * 100;
      const payload = { rates, source: 'Frankfurter (BCE)', updatedAt: new Date().toISOString() };
      setCached(cacheKey, payload, TTL_FX_MS * 5);
      return payload;
    } catch {
      const stale = getStale<{ rates: FxRates; source: string; updatedAt: string }>(cacheKey);
      if (stale) return stale.value;
      return {
        rates: { EUR: 1, USD: 1.08, GBP: 0.85, GBX: 85, CHF: 0.94, JPY: 165, CAD: 1.48, SEK: 11.4, DKK: 7.46, NOK: 11.7 },
        source: 'Referencia offline',
        updatedAt: new Date().toISOString(),
      };
    }
  }
}

async function resolveStockOrEtfQuote(originalSymbol: string, force = false): Promise<QuoteData> {
  const normalized = normalizeSymbol(originalSymbol, 'stock_etf');
  const cacheKey = `quote:stock_etf:${normalized.clean}`;

  if (!force) {
    const hit = getCached<QuoteData>(cacheKey);
    if (hit) {
      return { ...hit.value, symbol: originalSymbol, marketStatus: hit.value.marketStatus === 'live' ? 'live' : 'cached' };
    }
  }

  const candidates = [...normalized.yahooCandidates];
  let lastErr: unknown;

  for (const sym of candidates) {
    try {
      const result = await fetchYahooChart(sym, '1y', '1d', true);
      const meta = result.meta!;
      const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const price = meta.regularMarketPrice ?? closes[closes.length - 1];
      if (!price || !Number.isFinite(price)) {
        throw new Error(`Sin precio para ${sym}`);
      }
      const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? (closes.length >= 2 ? closes[closes.length - 2] : price);
      // Use last two daily closes for accurate 1D change when chartPreviousClose reflects 1y range start!
      let dailyPrev = prevClose;
      if (closes.length >= 2) {
        const lastClose = closes[closes.length - 1];
        dailyPrev = Math.abs(lastClose - price) / price < 0.0005 ? closes[closes.length - 2] : lastClose;
      } else if (meta.previousClose && meta.previousClose > 0) {
        dailyPrev = meta.previousClose;
      }

      const changePct24h = dailyPrev > 0 ? ((price - dailyPrev) / dailyPrev) * 100 : 0;
      const currency = meta.currency ?? normalized.knownCurrency ?? 'EUR';
      const dividend = extractDividendData(result.events?.dividends, price);
      const quote: QuoteData = {
        symbol: originalSymbol,
        resolvedSymbol: sym,
        price,
        previousClose: dailyPrev > 0 ? dailyPrev : price,
        changePct24h,
        currency,
        name: normalized.knownName ?? meta.shortName ?? meta.longName ?? sym,
        source: 'Yahoo Finance',
        marketStatus: isYahooMarketOpen(meta) ? 'live' : 'closed',
        updatedAt: new Date().toISOString(),
        priceDate: toIsoFromUnix(meta.regularMarketTime),
        dividend,
      };
      setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
      return quote;
    } catch (err) {
      lastErr = err;
    }
  }

  // Fallback: Yahoo search by clean ticker/ISIN
  try {
    const searchHits = await fetchYahooSearch(normalized.isin ?? normalized.clean);
    const best = searchHits.find((h) => h.quoteType === 'ETF' || h.quoteType === 'EQUITY' || h.quoteType === 'MUTUALFUND');
    if (best && !candidates.includes(best.symbol)) {
      const result = await fetchYahooChart(best.symbol, '1y', '1d', true);
      const meta = result.meta!;
      const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const price = meta.regularMarketPrice ?? closes[closes.length - 1];
      if (price && Number.isFinite(price)) {
        const dailyPrev = closes.length >= 2 ? closes[closes.length - 2] : price;
        const quote: QuoteData = {
          symbol: originalSymbol,
          resolvedSymbol: best.symbol,
          price,
          previousClose: dailyPrev,
          changePct24h: dailyPrev > 0 ? ((price - dailyPrev) / dailyPrev) * 100 : 0,
          currency: meta.currency ?? 'EUR',
          name: meta.shortName ?? meta.longName ?? best.symbol,
          source: 'Yahoo Finance',
          marketStatus: isYahooMarketOpen(meta) ? 'live' : 'closed',
          updatedAt: new Date().toISOString(),
          priceDate: toIsoFromUnix(meta.regularMarketTime),
          dividend: extractDividendData(result.events?.dividends, price),
        };
        setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
        return quote;
      }
    }
  } catch (err) {
    lastErr = err;
  }

  const stale = getStale<QuoteData>(cacheKey);
  if (stale) {
    return { ...stale.value, symbol: originalSymbol, marketStatus: 'stale' };
  }

  return {
    symbol: originalSymbol,
    resolvedSymbol: normalized.clean,
    price: 0,
    previousClose: 0,
    changePct24h: 0,
    currency: normalized.knownCurrency ?? 'EUR',
    source: 'Yahoo Finance',
    marketStatus: 'error',
    updatedAt: new Date().toISOString(),
    error: lastErr instanceof Error ? lastErr.message : 'No disponible',
  };
}

async function resolveFundQuote(originalSymbol: string, force = false): Promise<QuoteData> {
  const normalized = normalizeSymbol(originalSymbol, 'fund');
  const cacheKey = `quote:fund:${normalized.isin ?? normalized.morningstarId ?? normalized.clean}`;

  if (!force) {
    const hit = getCached<QuoteData>(cacheKey);
    if (hit) {
      return { ...hit.value, symbol: originalSymbol, marketStatus: 'cached' };
    }
  }

  let lastErr: unknown;

  // 1) Try Yahoo Finance chart with mapped Morningstar / exchange tickers
  for (const sym of normalized.yahooCandidates) {
    try {
      const result = await fetchYahooChart(sym, '1mo', '1d', false);
      const meta = result.meta!;
      const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const price = meta.regularMarketPrice ?? closes[closes.length - 1];
      if (!price || !Number.isFinite(price)) continue;

      let dailyPrev = price;
      if (closes.length >= 2) {
        const lastClose = closes[closes.length - 1];
        dailyPrev = Math.abs(lastClose - price) / price < 0.0005 ? closes[closes.length - 2] : lastClose;
      } else if (meta.previousClose && meta.previousClose > 0) {
        dailyPrev = meta.previousClose;
      }

      const quote: QuoteData = {
        symbol: originalSymbol,
        resolvedSymbol: sym,
        price,
        previousClose: dailyPrev > 0 ? dailyPrev : price,
        changePct24h: dailyPrev > 0 ? ((price - dailyPrev) / dailyPrev) * 100 : 0,
        currency: meta.currency ?? normalized.knownCurrency ?? 'EUR',
        name: normalized.knownName ?? meta.shortName ?? meta.longName ?? sym,
        source: 'Yahoo Finance',
        marketStatus: 'closed',
        updatedAt: new Date().toISOString(),
        priceDate: toIsoFromUnix(meta.regularMarketTime),
      };
      setCached(cacheKey, quote, TTL_FUND_MS);
      return quote;
    } catch (err) {
      lastErr = err;
    }
  }

  // 2) Try FT Markets tearsheet (great for European ISINs)
  for (const ftSym of normalized.ftCandidates) {
    try {
      const quote = await fetchFtFundQuote(ftSym, originalSymbol);
      quote.name = normalized.knownName ?? quote.name ?? originalSymbol;
      setCached(cacheKey, quote, TTL_FUND_MS);
      return quote;
    } catch (err) {
      lastErr = err;
    }
  }

  // 3) Try Yahoo Finance Search with clean ISIN / ID
  try {
    const query = normalized.isin ?? normalized.morningstarId ?? normalized.clean;
    const hits = await fetchYahooSearch(query);
    for (const h of hits.slice(0, 3)) {
      try {
        const result = await fetchYahooChart(h.symbol, '1mo', '1d', false);
        const meta = result.meta!;
        const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
        const price = meta.regularMarketPrice ?? closes[closes.length - 1];
        if (!price || !Number.isFinite(price)) continue;
        const dailyPrev = closes.length >= 2 ? closes[closes.length - 2] : price;
        const quote: QuoteData = {
          symbol: originalSymbol,
          resolvedSymbol: h.symbol,
          price,
          previousClose: dailyPrev,
          changePct24h: dailyPrev > 0 ? ((price - dailyPrev) / dailyPrev) * 100 : 0,
          currency: meta.currency ?? 'EUR',
          name: normalized.knownName ?? meta.shortName ?? meta.longName ?? h.symbol,
          source: 'Yahoo Finance',
          marketStatus: 'closed',
          updatedAt: new Date().toISOString(),
          priceDate: toIsoFromUnix(meta.regularMarketTime),
        };
        setCached(cacheKey, quote, TTL_FUND_MS);
        return quote;
      } catch (err) {
        lastErr = err;
      }
    }
  } catch (err) {
    lastErr = err;
  }

  const stale = getStale<QuoteData>(cacheKey);
  if (stale) {
    return { ...stale.value, symbol: originalSymbol, marketStatus: 'stale' };
  }

  return {
    symbol: originalSymbol,
    resolvedSymbol: normalized.clean,
    price: 0,
    previousClose: 0,
    changePct24h: 0,
    currency: normalized.knownCurrency ?? 'EUR',
    name: normalized.knownName,
    source: 'Yahoo / FT',
    marketStatus: 'error',
    updatedAt: new Date().toISOString(),
    error: lastErr instanceof Error ? lastErr.message : 'Fondo no encontrado (usa precio manual)',
  };
}

async function resolveCryptoQuote(originalSymbol: string, coinId?: string, force = false): Promise<QuoteData> {
  const base = normalizeCryptoBaseSymbol(originalSymbol);
  const cacheKey = `quote:crypto:${base}`;

  if (!force) {
    const hit = getCached<QuoteData>(cacheKey);
    if (hit) {
      return { ...hit.value, symbol: originalSymbol, marketStatus: 'live' };
    }
  }

  let lastErr: unknown;

  // 1) Binance Public API (direct EUR pair, ultra fast, 24/7, no key)
  try {
    const pair = `${base}EUR`;
    const res = await trackedFetch(
      'Binance',
      `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(pair)}`,
    );
    const data = (await res.json()) as {
      lastPrice?: string;
      prevClosePrice?: string;
      priceChangePercent?: string;
    };
    const price = Number.parseFloat(data.lastPrice ?? '');
    const prev = Number.parseFloat(data.prevClosePrice ?? '');
    const pct = Number.parseFloat(data.priceChangePercent ?? '');
    if (Number.isFinite(price) && price > 0) {
      const quote: QuoteData = {
        symbol: originalSymbol,
        resolvedSymbol: pair,
        price,
        previousClose: Number.isFinite(prev) && prev > 0 ? prev : price,
        changePct24h: Number.isFinite(pct) ? pct : 0,
        currency: 'EUR',
        source: 'Binance',
        marketStatus: 'live',
        updatedAt: new Date().toISOString(),
      };
      setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
      return quote;
    }
  } catch (err) {
    lastErr = err;
  }

  // 2) Binance USDT pair converted to EUR
  try {
    const pair = `${base}USDT`;
    const [res, fx] = await Promise.all([
      trackedFetch('Binance', `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(pair)}`),
      getFxRates(false),
    ]);
    const data = (await res.json()) as {
      lastPrice?: string;
      prevClosePrice?: string;
      priceChangePercent?: string;
    };
    const priceUsd = Number.parseFloat(data.lastPrice ?? '');
    const prevUsd = Number.parseFloat(data.prevClosePrice ?? '');
    const pct = Number.parseFloat(data.priceChangePercent ?? '');
    const usdPerEur = fx.rates.USD ?? 1.08;
    if (Number.isFinite(priceUsd) && priceUsd > 0 && usdPerEur > 0) {
      const quote: QuoteData = {
        symbol: originalSymbol,
        resolvedSymbol: pair,
        price: priceUsd / usdPerEur,
        previousClose: Number.isFinite(prevUsd) && prevUsd > 0 ? prevUsd / usdPerEur : priceUsd / usdPerEur,
        changePct24h: Number.isFinite(pct) ? pct : 0,
        currency: 'EUR',
        source: 'Binance',
        marketStatus: 'live',
        updatedAt: new Date().toISOString(),
      };
      setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
      return quote;
    }
  } catch (err) {
    lastErr = err;
  }

  // 3) CoinGecko fallback
  try {
    const id = coinId ?? COMMON_CRYPTO_COINGECKO_IDS[base];
    if (id) {
      const res = await trackedFetch(
        'CoinGecko',
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=eur&include_24hr_change=true`,
      );
      const data = (await res.json()) as Record<string, { eur?: number; eur_24h_change?: number }>;
      const item = data[id];
      if (item?.eur && item.eur > 0) {
        const pct = item.eur_24h_change ?? 0;
        const denom = 1 + pct / 100;
        const quote: QuoteData = {
          symbol: originalSymbol,
          resolvedSymbol: id,
          price: item.eur,
          previousClose: denom > 0 ? item.eur / denom : item.eur,
          changePct24h: pct,
          currency: 'EUR',
          source: 'CoinGecko',
          marketStatus: 'live',
          updatedAt: new Date().toISOString(),
        };
        setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
        return quote;
      }
    }
  } catch (err) {
    lastErr = err;
  }

  // 4) Yahoo Finance crypto fallback (e.g. BTC-EUR)
  try {
    const result = await fetchYahooChart(`${base}-EUR`, '5d', '1d', false);
    const meta = result.meta!;
    const price = meta.regularMarketPrice;
    if (price && Number.isFinite(price)) {
      const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const prev = closes.length >= 2 ? closes[closes.length - 2] : price;
      const quote: QuoteData = {
        symbol: originalSymbol,
        resolvedSymbol: `${base}-EUR`,
        price,
        previousClose: prev,
        changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
        currency: 'EUR',
        source: 'Yahoo Finance',
        marketStatus: 'live',
        updatedAt: new Date().toISOString(),
      };
      setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
      return quote;
    }
  } catch (err) {
    lastErr = err;
  }

  const stale = getStale<QuoteData>(cacheKey);
  if (stale) {
    return { ...stale.value, symbol: originalSymbol, marketStatus: 'stale' };
  }

  return {
    symbol: originalSymbol,
    resolvedSymbol: base,
    price: 0,
    previousClose: 0,
    changePct24h: 0,
    currency: 'EUR',
    source: 'Binance / CoinGecko',
    marketStatus: 'error',
    updatedAt: new Date().toISOString(),
    error: lastErr instanceof Error ? lastErr.message : 'Cripto no disponible',
  };
}

async function resolveMetalQuote(originalSymbol: string, metalCode?: MetalCode, force = false): Promise<QuoteData> {
  const code: MetalCode = metalCode ?? (isMetalCode(originalSymbol.toUpperCase()) ? (originalSymbol.toUpperCase() as MetalCode) : 'XAU');
  const meta = METAL_YAHOO_SYMBOLS[code];
  const cacheKey = `quote:metal:${code}`;

  if (!force) {
    const hit = getCached<QuoteData>(cacheKey);
    if (hit) {
      return { ...hit.value, symbol: originalSymbol, marketStatus: hit.value.marketStatus === 'live' ? 'live' : 'cached' };
    }
  }

  try {
    const result = await fetchYahooChart(meta.yahoo, '5d', '1d', false);
    const yMeta = result.meta!;
    const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
    const price = yMeta.regularMarketPrice ?? closes[closes.length - 1];
    if (!price || !Number.isFinite(price)) {
      throw new Error(`Sin precio spot para ${code}`);
    }
    let dailyPrev = price;
    if (closes.length >= 2) {
      const lastClose = closes[closes.length - 1];
      dailyPrev = Math.abs(lastClose - price) / price < 0.0005 ? closes[closes.length - 2] : lastClose;
    }

    const quote: QuoteData = {
      symbol: originalSymbol,
      resolvedSymbol: meta.yahoo,
      price, // USD per troy ounce
      previousClose: dailyPrev,
      changePct24h: dailyPrev > 0 ? ((price - dailyPrev) / dailyPrev) * 100 : 0,
      currency: yMeta.currency ?? 'USD',
      name: meta.name,
      source: 'Yahoo Finance (Spot/Fut)',
      marketStatus: isYahooMarketOpen(yMeta) ? 'live' : 'closed',
      updatedAt: new Date().toISOString(),
      priceDate: toIsoFromUnix(yMeta.regularMarketTime),
    };
    setCached(cacheKey, quote, TTL_CONTINUOUS_MS);
    return quote;
  } catch (err) {
    const stale = getStale<QuoteData>(cacheKey);
    if (stale) return { ...stale.value, symbol: originalSymbol, marketStatus: 'stale' };
    return {
      symbol: originalSymbol,
      resolvedSymbol: meta.yahoo,
      price: 0,
      previousClose: 0,
      changePct24h: 0,
      currency: 'USD',
      name: meta.name,
      source: 'Yahoo Finance',
      marketStatus: 'error',
      updatedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Spot no disponible',
    };
  }
}

export interface QuoteBatchRequestItem {
  id: string;
  symbol: string;
  category: AssetCategory;
  coinId?: string;
  metalType?: 'physical' | 'etc';
  metalCode?: MetalCode;
  isin?: string;
}

export async function resolveQuotesBatch(
  items: QuoteBatchRequestItem[],
  force = false,
): Promise<Record<string, QuoteData>> {
  const results: Record<string, QuoteData> = {};

  await Promise.allSettled(
    items.map(async (item) => {
      if (item.category === 'cash') return;
      let quote: QuoteData;
      if (item.category === 'crypto') {
        quote = await resolveCryptoQuote(item.symbol, item.coinId, force);
      } else if (item.category === 'metal' && (item.metalType ?? 'physical') === 'physical') {
        quote = await resolveMetalQuote(item.symbol, item.metalCode, force);
      } else if (item.category === 'fund') {
        quote = await resolveFundQuote(item.isin ?? item.symbol, force);
        quote.symbol = item.symbol;
      } else {
        quote = await resolveStockOrEtfQuote(item.symbol, force);
      }
      results[item.id] = quote;
    }),
  );

  return results;
}

export async function searchAssets(query: string, category?: AssetCategory): Promise<SearchResultItem[]> {
  const q = query.trim();
  if (!q) {
    if (category === 'metal') {
      return (Object.keys(METAL_YAHOO_SYMBOLS) as MetalCode[]).map((code) => ({
        symbol: code,
        resolvedSymbol: METAL_YAHOO_SYMBOLS[code].yahoo,
        name: METAL_YAHOO_SYMBOLS[code].name,
        category: 'metal',
        currency: 'USD',
        metalCode: code,
        metalType: 'physical',
        source: 'Spot integrado',
      }));
    }
    if (category === 'crypto') {
      return ['BTC', 'ETH', 'SOL', 'ADA', 'XRP', 'BNB'].map((sym) => ({
        symbol: sym,
        resolvedSymbol: `${sym}EUR`,
        name: `${sym} (${COMMON_CRYPTO_COINGECKO_IDS[sym] ?? sym})`,
        category: 'crypto',
        currency: 'EUR',
        coinId: COMMON_CRYPTO_COINGECKO_IDS[sym],
        source: 'Binance',
      }));
    }
    return [];
  }

  const cacheKey = `search:${category ?? 'all'}:${q.toLowerCase()}`;
  const hit = getCached<SearchResultItem[]>(cacheKey);
  if (hit) return hit.value;

  const results: SearchResultItem[] = [];
  const lower = q.toLowerCase();

  // Built-in physical metals match
  if (!category || category === 'metal') {
    const metalKeywords: Array<{ code: MetalCode; terms: string[] }> = [
      { code: 'XAU', terms: ['oro', 'gold', 'xau', 'gc=f'] },
      { code: 'XAG', terms: ['plata', 'silver', 'xag', 'si=f'] },
      { code: 'XPT', terms: ['platino', 'platinum', 'xpt', 'pl=f'] },
      { code: 'XPD', terms: ['paladio', 'palladium', 'xpd', 'pa=f'] },
    ];
    for (const mk of metalKeywords) {
      if (mk.terms.some((t) => lower.includes(t) || t.includes(lower))) {
        results.push({
          symbol: mk.code,
          resolvedSymbol: METAL_YAHOO_SYMBOLS[mk.code].yahoo,
          name: METAL_YAHOO_SYMBOLS[mk.code].name,
          category: 'metal',
          currency: 'USD',
          metalCode: mk.code,
          metalType: 'physical',
          source: 'Spot integrado',
        });
      }
    }
  }

  // Known funds shortcut
  if (!category || category === 'fund') {
    const kf = findKnownFund(q);
    if (kf) {
      results.push({
        symbol: kf.isin ?? `${kf.morningstarId}.MC`,
        resolvedSymbol: kf.yahooCandidates[0],
        name: kf.name,
        category: 'fund',
        currency: kf.currency,
        isin: kf.isin,
        morningstarId: kf.morningstarId,
        source: 'Registro fondos',
      });
    } else {
      for (const f of KNOWN_FUNDS) {
        if (
          f.name.toLowerCase().includes(lower) ||
          f.isin?.toLowerCase().includes(lower) ||
          f.morningstarId.toLowerCase().includes(lower)
        ) {
          results.push({
            symbol: f.isin ?? `${f.morningstarId}.MC`,
            resolvedSymbol: f.yahooCandidates[0],
            name: f.name,
            category: 'fund',
            currency: f.currency,
            isin: f.isin,
            morningstarId: f.morningstarId,
            source: 'Registro fondos',
          });
        }
      }
    }
  }

  // Crypto search via CoinGecko
  if (category === 'crypto') {
    try {
      const res = await trackedFetch(
        'CoinGecko',
        `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(q)}`,
      );
      const data = (await res.json()) as {
        coins?: Array<{ id: string; symbol: string; name: string }>;
      };
      for (const c of (data.coins ?? []).slice(0, 8)) {
        results.push({
          symbol: c.symbol.toUpperCase(),
          resolvedSymbol: `${c.symbol.toUpperCase()}EUR`,
          name: `${c.name} (${c.symbol.toUpperCase()})`,
          category: 'crypto',
          currency: 'EUR',
          coinId: c.id,
          source: 'CoinGecko / Binance',
        });
      }
    } catch {
      const upper = q.toUpperCase();
      if (COMMON_CRYPTO_COINGECKO_IDS[upper]) {
        results.push({
          symbol: upper,
          resolvedSymbol: `${upper}EUR`,
          name: `${COMMON_CRYPTO_COINGECKO_IDS[upper]} (${upper})`,
          category: 'crypto',
          currency: 'EUR',
          coinId: COMMON_CRYPTO_COINGECKO_IDS[upper],
          source: 'Binance',
        });
      }
    }
    setCached(cacheKey, results, TTL_SEARCH_MS);
    return results;
  }

  // Yahoo Finance search (stocks, ETFs, funds, ETCs)
  const normalized = normalizeSymbol(q, category);
  try {
    const searchQuery = normalized.isin ?? normalized.morningstarId ?? normalized.clean;
    const hits = await fetchYahooSearch(searchQuery);
    for (const h of hits) {
      const qt = h.quoteType ?? '';
      let cat: AssetCategory = 'stock_etf';
      if (qt === 'MUTUALFUND') cat = 'fund';
      else if (qt === 'CRYPTOCURRENCY') cat = 'crypto';
      else if (category === 'metal') cat = 'metal';

      if (category && category !== 'metal' && cat !== category && !(category === 'fund' && qt === 'ETF')) {
        continue;
      }

      if (!results.some((r) => r.resolvedSymbol === h.symbol)) {
        results.push({
          symbol: h.symbol,
          resolvedSymbol: h.symbol,
          name: h.shortname ?? h.longname ?? h.symbol,
          category: cat,
          exchange: h.exchDisp ?? h.exchange,
          currency: h.symbol.endsWith('.DE') || h.symbol.endsWith('.F') || h.symbol.endsWith('.MC') || h.symbol.endsWith('.PA') || h.symbol.endsWith('.AS') || h.symbol.endsWith('.MI') ? 'EUR' : h.symbol.endsWith('.L') ? 'GBX' : 'USD',
          metalType: cat === 'metal' ? 'etc' : undefined,
          source: 'Yahoo Finance',
        });
      }
    }
  } catch {
    // Ignore search failure; still offer normalized direct symbol below
  }

  // If user typed a valid alias / ISIN / ticker with no exact match, offer direct add option
  if (results.length === 0 || (normalized.knownName && !results.some((r) => r.symbol === normalized.raw.toUpperCase()))) {
    results.unshift({
      symbol: q.toUpperCase(),
      resolvedSymbol: normalized.yahooCandidates[0] ?? normalized.clean,
      name: normalized.knownName ?? `Usar identificador: ${q.toUpperCase()}`,
      category: category ?? normalized.suggestedCategory ?? 'stock_etf',
      currency: normalized.knownCurrency ?? 'EUR',
      isin: normalized.isin,
      morningstarId: normalized.morningstarId,
      source: 'Normalizado',
    });
  }

  setCached(cacheKey, results.slice(0, 12), TTL_SEARCH_MS);
  return results.slice(0, 12);
}

function mapRangeToYahoo(range: TimeRange): { range: string; interval: string; ttl: number } {
  switch (range) {
    case '1D':
      return { range: '1d', interval: '5m', ttl: TTL_HISTORY_INTRADAY_MS };
    case '1S':
      return { range: '5d', interval: '30m', ttl: TTL_HISTORY_INTRADAY_MS };
    case '1M':
      return { range: '1mo', interval: '1d', ttl: TTL_HISTORY_DAILY_MS };
    case '1A':
      return { range: '1y', interval: '1d', ttl: TTL_HISTORY_DAILY_MS };
    case 'Todo':
      return { range: '5y', interval: '1wk', ttl: TTL_HISTORY_DAILY_MS };
  }
}

export async function getAssetHistory(
  symbol: string,
  category: AssetCategory,
  range: TimeRange,
  metalCode?: MetalCode,
): Promise<{ timestamps: number[]; values: number[]; currency: string; source: string }> {
  const cacheKey = `history:${category}:${metalCode ?? symbol}:${range}`;
  const hit = getCached<{ timestamps: number[]; values: number[]; currency: string; source: string }>(cacheKey);
  if (hit) return hit.value;

  const { range: yRange, interval, ttl } = mapRangeToYahoo(range);

  let targetYahoo = symbol;
  if (category === 'crypto') {
    const base = normalizeCryptoBaseSymbol(symbol);
    // Try Binance klines for ultra-accurate 24/7 crypto history
    try {
      const bInterval = range === '1D' ? '15m' : range === '1S' ? '1h' : range === 'Todo' ? '1w' : '1d';
      const limit = range === '1D' ? 96 : range === '1S' ? 168 : range === '1M' ? 30 : range === '1A' ? 365 : 260;
      const res = await trackedFetch(
        'Binance',
        `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(base + 'EUR')}&interval=${bInterval}&limit=${limit}`,
      );
      const rows = (await res.json()) as Array<[number, string, string, string, string]>;
      const timestamps: number[] = [];
      const values: number[] = [];
      for (const row of rows) {
        timestamps.push(Math.floor(row[0] / 1000));
        values.push(Number.parseFloat(row[4]));
      }
      if (values.length > 0) {
        const out = { timestamps, values, currency: 'EUR', source: 'Binance' };
        setCached(cacheKey, out, ttl);
        return out;
      }
    } catch {
      targetYahoo = `${base}-EUR`;
    }
  } else if (category === 'metal' && metalCode) {
    targetYahoo = METAL_YAHOO_SYMBOLS[metalCode].yahoo;
  } else {
    const norm = normalizeSymbol(symbol, category);
    targetYahoo = norm.yahooCandidates[0] ?? norm.clean;
  }

  try {
    const result = await fetchYahooChart(targetYahoo, yRange, interval, false);
    const ts = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const timestamps: number[] = [];
    const values: number[] = [];
    for (let i = 0; i < Math.min(ts.length, closes.length); i += 1) {
      const c = closes[i];
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        timestamps.push(ts[i]);
        values.push(c);
      }
    }
    const out = {
      timestamps,
      values,
      currency: result.meta?.currency ?? 'EUR',
      source: 'Yahoo Finance',
    };
    setCached(cacheKey, out, ttl);
    return out;
  } catch {
    const stale = getStale<{ timestamps: number[]; values: number[]; currency: string; source: string }>(cacheKey);
    if (stale) return stale.value;
    return { timestamps: [], values: [], currency: 'EUR', source: 'Sin histórico' };
  }
}

export function getApiHealth(): ApiHealthResponse {
  const providers: ProviderHealth[] = PROVIDERS.map((name) => {
    const acc = ensureTelemetry(name);
    return {
      provider: name,
      ok: acc.ok,
      lastSuccess: acc.lastSuccess,
      lastError: acc.lastError,
      errorMessage: acc.errorMessage,
      avgLatencyMs: acc.requests > 0 ? Math.round(acc.totalLatencyMs / acc.requests) : 0,
      requests: acc.requests,
      failures: acc.failures,
    };
  });

  return {
    timestamp: new Date().toISOString(),
    cacheEntries: cache.size,
    staleEntries: staleCache.size,
    providers,
  };
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  setCorsHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > 1_000_000) {
        reject(new Error('Body demasiado grande'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

export async function handleMarketApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/market/')) return false;

  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }

  try {
    if (url.pathname === '/api/market/fx' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      const data = await getFxRates(force);
      sendJson(res, 200, data);
      return true;
    }

    if (url.pathname === '/api/market/health' && req.method === 'GET') {
      sendJson(res, 200, getApiHealth());
      return true;
    }

    if (url.pathname === '/api/market/search' && req.method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const category = (url.searchParams.get('category') || undefined) as AssetCategory | undefined;
      const items = await searchAssets(q, category);
      sendJson(res, 200, { items });
      return true;
    }

    if (url.pathname === '/api/market/quotes' && req.method === 'POST') {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw || '{}') as { items?: QuoteBatchRequestItem[]; force?: boolean };
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const force = Boolean(parsed.force);
      const quotes = await resolveQuotesBatch(items, force);
      sendJson(res, 200, { quotes, updatedAt: new Date().toISOString() });
      return true;
    }

    if (url.pathname === '/api/market/history' && req.method === 'GET') {
      const symbol = url.searchParams.get('symbol') ?? '';
      const category = (url.searchParams.get('category') ?? 'stock_etf') as AssetCategory;
      const range = (url.searchParams.get('range') ?? '1M') as TimeRange;
      const metalCode = (url.searchParams.get('metalCode') || undefined) as MetalCode | undefined;
      if (!symbol) {
        sendJson(res, 400, { error: 'Falta symbol' });
        return true;
      }
      const history = await getAssetHistory(symbol, category, range, metalCode);
      sendJson(res, 200, history);
      return true;
    }

    sendJson(res, 404, { error: 'Endpoint no encontrado' });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Error interno del proxy de mercado',
    });
    return true;
  }
}
