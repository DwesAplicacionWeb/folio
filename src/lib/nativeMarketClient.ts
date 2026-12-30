import { CapacitorHttp } from '@capacitor/core';
import type {
  ApiHealthResponse,
  AssetCategory,
  DividendData,
  DividendEventRecord,
  FxRates,
  Holding,
  MetalCode,
  PayoutFrequency,
  ProviderHealth,
  QuoteData,
  SearchResultItem,
  TimeRange,
} from '../types/portfolio.ts';
import {
  COMMON_CRYPTO_COINGECKO_IDS,
  KNOWN_FUNDS,
  METAL_YAHOO_SYMBOLS,
  findKnownFund,
  isMetalCode,
  normalizeCryptoBaseSymbol,
  normalizeSymbol,
} from './symbolNormalizer.ts';

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const TTL_CONTINUOUS_MS = 55_000;
const TTL_FUND_MS = 12 * 60 * 60 * 1000;
const TTL_SEARCH_MS = 10 * 60 * 1000;

const cache = new Map<string, { value: unknown; expiresAt: number }>();
const stale = new Map<string, unknown>();

const PROVIDERS = ['Yahoo Finance', 'Binance', 'CoinGecko', 'FT Markets', 'Frankfurter'] as const;
const stats = new Map<string, { ok: boolean; lastSuccess?: string; lastError?: string; errorMessage?: string; totalMs: number; reqs: number; fails: number }>();
for (const p of PROVIDERS) {
  stats.set(p, { ok: true, totalMs: 0, reqs: 0, fails: 0 });
}

async function nativeGet<T = unknown>(provider: string, url: string, accept = 'application/json'): Promise<T> {
  const s = stats.get(provider)!;
  s.reqs += 1;
  const start = Date.now();
  try {
    const res = await CapacitorHttp.get({
      url,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      connectTimeout: 8000,
      readTimeout: 8000,
    });
    s.totalMs += Date.now() - start;
    if (res.status < 200 || res.status >= 300) {
      s.fails += 1;
      s.ok = false;
      s.lastError = new Date().toISOString();
      s.errorMessage = `HTTP ${res.status}`;
      throw new Error(`${provider} HTTP ${res.status}`);
    }
    s.ok = true;
    s.lastSuccess = new Date().toISOString();
    s.errorMessage = undefined;
    return res.data as T;
  } catch (err) {
    s.totalMs += Date.now() - start;
    s.fails += 1;
    s.ok = false;
    s.lastError = new Date().toISOString();
    s.errorMessage = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

function getCache<T>(k: string): T | null {
  const hit = cache.get(k);
  return hit && hit.expiresAt > Date.now() ? (hit.value as T) : null;
}

function setCache<T>(k: string, value: T, ttl: number): void {
  cache.set(k, { value, expiresAt: Date.now() + ttl });
  stale.set(k, value);
}

interface YahooChart {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        shortName?: string;
        longName?: string;
        regularMarketPrice?: number;
        previousClose?: number;
        regularMarketTime?: number;
        currentTradingPeriod?: { regular?: { start?: number; end?: number } };
      };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      events?: { dividends?: Record<string, { amount: number; date: number }> };
    }>;
  };
}

function toIsoDateUnix(sec?: number): string | undefined {
  return sec && Number.isFinite(sec) ? new Date(sec * 1000).toISOString().slice(0, 10) : undefined;
}

function estimateNextDate(lastIso: string, frequency: PayoutFrequency): string | undefined {
  const d = new Date(`${lastIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return undefined;
  const step = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : frequency === 'semiannual' ? 6 : 12;
  const now = new Date();
  let guard = 0;
  while (d < now && guard < 24) {
    d.setUTCMonth(d.getUTCMonth() + step);
    guard += 1;
  }
  return d.toISOString().slice(0, 10);
}

function computeDailyPrev(closes: number[], price: number, metaPrev?: number): number {
  if (closes.length >= 2) {
    const lastClose = closes[closes.length - 1];
    return Math.abs(lastClose - price) / price < 0.0005 ? closes[closes.length - 2] : lastClose;
  }
  return metaPrev && metaPrev > 0 ? metaPrev : price;
}

function extractDiv(divMap: Record<string, { amount: number; date: number }> | undefined, price: number): DividendData | undefined {
  if (!divMap) return undefined;
  const entries = Object.values(divMap)
    .filter((d) => Number.isFinite(d.amount) && d.amount > 0 && Number.isFinite(d.date))
    .sort((a, b) => a.date - b.date);
  if (entries.length === 0) return undefined;
  const cutoff = Math.floor(Date.now() / 1000) - 370 * 86400;
  const eff = entries.filter((e) => e.date >= cutoff);
  const use = eff.length > 0 ? eff : entries.slice(-1);
  const annualPerShare = use.reduce((a, e) => a + e.amount, 0);
  const frequency: PayoutFrequency = use.length >= 10 ? 'monthly' : use.length >= 3 ? 'quarterly' : use.length === 2 ? 'semiannual' : 'annual';
  const lastExDate = toIsoDateUnix(entries[entries.length - 1].date);
  const nextExDate = lastExDate ? estimateNextDate(lastExDate, frequency) : undefined;
  let nextPayDate: string | undefined;
  if (nextExDate) {
    const dt = new Date(`${nextExDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + 14);
    nextPayDate = dt.toISOString().slice(0, 10);
  }
  const history: DividendEventRecord[] = entries.slice(-12).map((e) => ({ date: toIsoDateUnix(e.date) ?? '', amount: e.amount }));
  return {
    annualPerShare,
    yieldPct: price > 0 ? (annualPerShare / price) * 100 : 0,
    frequency,
    lastExDate,
    nextExDate,
    nextPayDate,
    history,
  };
}

export async function nativeFetchFxRates(force = false): Promise<{ rates: FxRates; source: string; updatedAt: string }> {
  const key = 'fx:EUR';
  if (!force) {
    const hit = getCache<{ rates: FxRates; source: string; updatedAt: string }>(key);
    if (hit) return hit;
  }
  const pairs = ['USD', 'GBP', 'CHF', 'JPY', 'CAD', 'SEK', 'DKK', 'NOK'];
  try {
    const settled = await Promise.allSettled(
      pairs.map(async (curr) => {
        const data = await nativeGet<YahooChart>('Yahoo Finance', `https://query1.finance.yahoo.com/v8/finance/chart/EUR${curr}=X?interval=1d&range=5d`);
        const price = data.chart?.result?.[0]?.meta?.regularMarketPrice;
        if (!price || price <= 0) throw new Error('invalid fx');
        return [curr, price] as const;
      }),
    );
    const rates: FxRates = { EUR: 1 };
    let ok = 0;
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        rates[s.value[0]] = s.value[1];
        ok += 1;
      }
    }
    if (rates.GBP) rates.GBX = rates.GBP * 100;
    if (ok >= 3) {
      const payload = { rates, source: 'Yahoo Finance (Nativo)', updatedAt: new Date().toISOString() };
      setCache(key, payload, TTL_CONTINUOUS_MS);
      return payload;
    }
    throw new Error('fx insufficient');
  } catch {
    try {
      const d = await nativeGet<{ rates?: Record<string, number> }>('Frankfurter', 'https://api.frankfurter.app/latest?from=EUR&to=USD,GBP,CHF,JPY,CAD,SEK,DKK,NOK');
      const rates: FxRates = { EUR: 1, ...(d.rates ?? {}) };
      if (rates.GBP) rates.GBX = rates.GBP * 100;
      const payload = { rates, source: 'Frankfurter (BCE)', updatedAt: new Date().toISOString() };
      setCache(key, payload, TTL_CONTINUOUS_MS * 5);
      return payload;
    } catch {
      return (stale.get(key) as { rates: FxRates; source: string; updatedAt: string }) ?? {
        rates: { EUR: 1, USD: 1.08, GBP: 0.85, GBX: 85, CHF: 0.94, JPY: 165 },
        source: 'Referencia offline',
        updatedAt: new Date().toISOString(),
      };
    }
  }
}

export async function nativeFetchQuotesBatch(holdings: Holding[], force = false): Promise<Record<string, QuoteData>> {
  const out: Record<string, QuoteData> = {};
  await Promise.allSettled(
    holdings.map(async (h) => {
      if (h.category === 'cash') return;
      if (h.category === 'crypto') {
        const base = normalizeCryptoBaseSymbol(h.symbol);
        const key = `crypto:${base}`;
        if (!force) {
          const hit = getCache<QuoteData>(key);
          if (hit) {
            out[h.id] = { ...hit, symbol: h.symbol };
            return;
          }
        }
        // 1) Binance EUR pair
        try {
          const d = await nativeGet<{ lastPrice?: string; prevClosePrice?: string; priceChangePercent?: string }>(
            'Binance',
            `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(base + 'EUR')}`,
          );
          const price = Number.parseFloat(d.lastPrice ?? '');
          if (Number.isFinite(price) && price > 0) {
            const q: QuoteData = {
              symbol: h.symbol,
              resolvedSymbol: `${base}EUR`,
              price,
              previousClose: Number.parseFloat(d.prevClosePrice ?? '') || price,
              changePct24h: Number.parseFloat(d.priceChangePercent ?? '') || 0,
              currency: 'EUR',
              source: 'Binance (Nativo)',
              marketStatus: 'live',
              updatedAt: new Date().toISOString(),
            };
            setCache(key, q, TTL_CONTINUOUS_MS);
            out[h.id] = q;
            return;
          }
        } catch {
          // Try USDT pair next
        }
        // 2) Binance USDT pair converted to EUR
        try {
          const [d, fx] = await Promise.all([
            nativeGet<{ lastPrice?: string; prevClosePrice?: string; priceChangePercent?: string }>(
              'Binance',
              `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(base + 'USDT')}`,
            ),
            nativeFetchFxRates(false),
          ]);
          const priceUsd = Number.parseFloat(d.lastPrice ?? '');
          const prevUsd = Number.parseFloat(d.prevClosePrice ?? '');
          const usdPerEur = fx.rates.USD ?? 1.08;
          if (Number.isFinite(priceUsd) && priceUsd > 0 && usdPerEur > 0) {
            const q: QuoteData = {
              symbol: h.symbol,
              resolvedSymbol: `${base}USDT`,
              price: priceUsd / usdPerEur,
              previousClose: Number.isFinite(prevUsd) && prevUsd > 0 ? prevUsd / usdPerEur : priceUsd / usdPerEur,
              changePct24h: Number.parseFloat(d.priceChangePercent ?? '') || 0,
              currency: 'EUR',
              source: 'Binance (Nativo)',
              marketStatus: 'live',
              updatedAt: new Date().toISOString(),
            };
            setCache(key, q, TTL_CONTINUOUS_MS);
            out[h.id] = q;
            return;
          }
        } catch {
          // Try CoinGecko next
        }
        // 3) CoinGecko fallback
        const cid = h.coinId ?? COMMON_CRYPTO_COINGECKO_IDS[base];
        if (cid) {
          try {
            const data = await nativeGet<Record<string, { eur?: number; eur_24h_change?: number }>>(
              'CoinGecko',
              `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(cid)}&vs_currencies=eur&include_24hr_change=true`,
            );
            const price = data[cid]?.eur;
            if (price && price > 0) {
              const pct = data[cid]?.eur_24h_change ?? 0;
              const q: QuoteData = {
                symbol: h.symbol,
                resolvedSymbol: cid,
                price,
                previousClose: 1 + pct / 100 > 0 ? price / (1 + pct / 100) : price,
                changePct24h: pct,
                currency: 'EUR',
                source: 'CoinGecko (Nativo)',
                marketStatus: 'live',
                updatedAt: new Date().toISOString(),
              };
              setCache(key, q, TTL_CONTINUOUS_MS);
              out[h.id] = q;
              return;
            }
          } catch {
            // Fall through to stale cache
          }
        }
        const staleCrypto = stale.get(key) as QuoteData | undefined;
        if (staleCrypto) out[h.id] = { ...staleCrypto, symbol: h.symbol, marketStatus: 'stale' };
        return;
      }

      if (h.category === 'metal' && (h.metalType ?? 'physical') === 'physical') {
        const code: MetalCode = h.metalCode ?? (isMetalCode(h.symbol.toUpperCase()) ? (h.symbol.toUpperCase() as MetalCode) : 'XAU');
        const meta = METAL_YAHOO_SYMBOLS[code];
        const key = `metal:${code}`;
        if (!force) {
          const hit = getCache<QuoteData>(key);
          if (hit) {
            out[h.id] = { ...hit, symbol: h.symbol };
            return;
          }
        }
        try {
          const data = await nativeGet<YahooChart>('Yahoo Finance', `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(meta.yahoo)}?interval=1d&range=5d`);
          const res = data.chart?.result?.[0];
          const closes = (res?.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
          const price = res?.meta?.regularMarketPrice ?? closes[closes.length - 1];
          if (price && price > 0) {
            const prev = computeDailyPrev(closes, price, res?.meta?.previousClose);
            const q: QuoteData = {
              symbol: h.symbol,
              resolvedSymbol: meta.yahoo,
              price,
              previousClose: prev,
              changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
              currency: res?.meta?.currency ?? 'USD',
              name: meta.name,
              source: 'Yahoo Finance (Nativo)',
              marketStatus: 'live',
              updatedAt: new Date().toISOString(),
            };
            setCache(key, q, TTL_CONTINUOUS_MS);
            out[h.id] = q;
            return;
          }
        } catch {
          const staleMetal = stale.get(key) as QuoteData | undefined;
          if (staleMetal) out[h.id] = { ...staleMetal, symbol: h.symbol, marketStatus: 'stale' };
        }
        return;
      }

      // Stock / ETF / Fund
      const lookupKey = h.category === 'fund' ? (h.isin ?? h.symbol) : h.symbol;
      const norm = normalizeSymbol(lookupKey, h.category);
      const key = `${h.category}:${norm.isin ?? norm.morningstarId ?? norm.clean}`;
      if (!force) {
        const hit = getCache<QuoteData>(key);
        if (hit) {
          out[h.id] = { ...hit, symbol: h.symbol };
          return;
        }
      }
      for (const sym of norm.yahooCandidates) {
        try {
          const range = h.category === 'fund' ? '1mo' : '1y';
          const ev = h.category === 'fund' ? '' : '&events=div';
          const data = await nativeGet<YahooChart>('Yahoo Finance', `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=${range}${ev}`);
          const res = data.chart?.result?.[0];
          const closes = (res?.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
          const price = res?.meta?.regularMarketPrice ?? closes[closes.length - 1];
          if (!price || price <= 0) continue;
          const prev = computeDailyPrev(closes, price, res?.meta?.previousClose);
          const q: QuoteData = {
            symbol: h.symbol,
            resolvedSymbol: sym,
            price,
            previousClose: prev,
            changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
            currency: res?.meta?.currency ?? norm.knownCurrency ?? 'EUR',
            name: norm.knownName ?? res?.meta?.shortName ?? res?.meta?.longName ?? sym,
            source: 'Yahoo Finance (Nativo)',
            marketStatus: h.category === 'fund' ? 'closed' : 'live',
            updatedAt: new Date().toISOString(),
            priceDate: toIsoDateUnix(res?.meta?.regularMarketTime),
            dividend: h.category !== 'fund' ? extractDiv(res?.events?.dividends, price) : undefined,
          };
          setCache(key, q, h.category === 'fund' ? TTL_FUND_MS : TTL_CONTINUOUS_MS);
          out[h.id] = q;
          return;
        } catch {
          // next candidate
        }
      }
      if (h.category === 'fund') {
        for (const ftSym of norm.ftCandidates) {
          try {
            const html = await nativeGet<string>('FT Markets', `https://markets.ft.com/data/funds/tearsheet/summary?s=${encodeURIComponent(ftSym)}`, 'text/html');
            const m = typeof html === 'string'
              ? html.match(/Price\s*\(([A-Z]{3})\)\s*<\/span>\s*<span[^>]*class="[^"]*mod-ui-data-list__value[^"]*"[^>]*>\s*([\d,]+(?:\.\d+)?)/i)
              : null;
            if (m) {
              const price = Number.parseFloat(m[2].replace(/,/g, ''));
              const q: QuoteData = {
                symbol: h.symbol,
                resolvedSymbol: ftSym,
                price,
                previousClose: price,
                changePct24h: 0,
                currency: m[1].toUpperCase(),
                name: norm.knownName ?? h.name,
                source: 'FT Markets (Nativo)',
                marketStatus: 'closed',
                updatedAt: new Date().toISOString(),
              };
              setCache(key, q, TTL_FUND_MS);
              out[h.id] = q;
              return;
            }
          } catch {
            // next
          }
        }
      }
      // Fallback: Yahoo Finance search by ISIN / Morningstar ID / symbol
      try {
        const searchQ = norm.isin ?? norm.morningstarId ?? norm.clean;
        const searchData = await nativeGet<{ quotes?: Array<{ symbol?: string; shortname?: string; longname?: string }> }>(
          'Yahoo Finance',
          `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(searchQ)}&quotesCount=5&newsCount=0`,
        );
        for (const hit of searchData.quotes ?? []) {
          if (!hit.symbol || norm.yahooCandidates.includes(hit.symbol)) continue;
          try {
            const data = await nativeGet<YahooChart>('Yahoo Finance', `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(hit.symbol)}?interval=1d&range=${h.category === 'fund' ? '1mo' : '1y'}${h.category === 'fund' ? '' : '&events=div'}`);
            const res = data.chart?.result?.[0];
            const closes = (res?.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
            const price = res?.meta?.regularMarketPrice ?? closes[closes.length - 1];
            if (!price || price <= 0) continue;
            const prev = computeDailyPrev(closes, price, res?.meta?.previousClose);
            const q: QuoteData = {
              symbol: h.symbol,
              resolvedSymbol: hit.symbol,
              price,
              previousClose: prev,
              changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
              currency: res?.meta?.currency ?? 'EUR',
              name: norm.knownName ?? hit.shortname ?? hit.longname ?? hit.symbol,
              source: 'Yahoo Finance (Nativo)',
              marketStatus: h.category === 'fund' ? 'closed' : 'live',
              updatedAt: new Date().toISOString(),
              priceDate: toIsoDateUnix(res?.meta?.regularMarketTime),
              dividend: h.category !== 'fund' ? extractDiv(res?.events?.dividends, price) : undefined,
            };
            setCache(key, q, h.category === 'fund' ? TTL_FUND_MS : TTL_CONTINUOUS_MS);
            out[h.id] = q;
            return;
          } catch {
            // continue
          }
        }
      } catch {
        // ignore search fallback error
      }
      const staleQuote = stale.get(key) as QuoteData | undefined;
      if (staleQuote) {
        out[h.id] = { ...staleQuote, symbol: h.symbol, marketStatus: 'stale' };
      }
    }),
  );
  return out;
}

export async function nativeSearchAssets(query: string, category?: AssetCategory): Promise<SearchResultItem[]> {
  const q = query.trim();
  const key = `search:${category ?? 'all'}:${q.toLowerCase()}`;
  const hit = getCache<SearchResultItem[]>(key);
  if (hit) return hit;

  const items: SearchResultItem[] = [];
  if (category === 'crypto') {
    if (!q) {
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
    try {
      const data = await nativeGet<{ coins?: Array<{ id: string; symbol: string; name: string }> }>(
        'CoinGecko',
        `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(q)}`,
      );
      for (const c of (data.coins ?? []).slice(0, 8)) {
        items.push({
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
        items.push({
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
    setCache(key, items, TTL_SEARCH_MS);
    return items;
  }

  if (category === 'metal') {
    for (const code of Object.keys(METAL_YAHOO_SYMBOLS) as MetalCode[]) {
      items.push({ symbol: code, resolvedSymbol: METAL_YAHOO_SYMBOLS[code].yahoo, name: METAL_YAHOO_SYMBOLS[code].name, category: 'metal', currency: 'USD', metalCode: code, metalType: 'physical', source: 'Spot integrado' });
    }
  }
  if (!category || category === 'fund') {
    const kf = findKnownFund(q);
    if (kf) {
      items.push({ symbol: kf.isin ?? `${kf.morningstarId}.MC`, resolvedSymbol: kf.yahooCandidates[0], name: kf.name, category: 'fund', currency: kf.currency, isin: kf.isin, morningstarId: kf.morningstarId, source: 'Registro fondos' });
    } else if (!q) {
      for (const f of KNOWN_FUNDS) {
        items.push({ symbol: f.isin ?? `${f.morningstarId}.MC`, resolvedSymbol: f.yahooCandidates[0], name: f.name, category: 'fund', currency: f.currency, isin: f.isin, morningstarId: f.morningstarId, source: 'Registro fondos' });
      }
    }
  }
  if (q) {
    try {
      const norm = normalizeSymbol(q, category);
      const data = await nativeGet<{ quotes?: Array<{ symbol?: string; shortname?: string; longname?: string; quoteType?: string; exchDisp?: string }> }>(
        'Yahoo Finance',
        `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(norm.isin ?? norm.morningstarId ?? norm.clean)}&quotesCount=10&newsCount=0`,
      );
      for (const h of data.quotes ?? []) {
        if (!h.symbol) continue;
        const cat: AssetCategory = h.quoteType === 'MUTUALFUND' ? 'fund' : h.quoteType === 'CRYPTOCURRENCY' ? 'crypto' : 'stock_etf';
        if (!items.some((i) => i.resolvedSymbol === h.symbol)) {
          items.push({ symbol: h.symbol, resolvedSymbol: h.symbol, name: h.shortname ?? h.longname ?? h.symbol, category: cat, exchange: h.exchDisp, currency: h.symbol.endsWith('.L') ? 'GBX' : h.symbol.includes('.') ? 'EUR' : 'USD', source: 'Yahoo Finance' });
        }
      }
    } catch {
      // ignore
    }
  }
  setCache(key, items.slice(0, 12), TTL_SEARCH_MS);
  return items.slice(0, 12);
}

export async function nativeFetchHistory(
  symbol: string,
  category: AssetCategory,
  range: TimeRange,
  metalCode?: MetalCode,
): Promise<{ timestamps: number[]; values: number[]; currency: string; source: string }> {
  const yMap: Record<TimeRange, { range: string; interval: string }> = {
    '1D': { range: '1d', interval: '5m' },
    '1S': { range: '5d', interval: '30m' },
    '1M': { range: '1mo', interval: '1d' },
    '1A': { range: '1y', interval: '1d' },
    Todo: { range: '5y', interval: '1wk' },
  };
  const cfg = yMap[range] ?? yMap['1M'];
  const target =
    category === 'metal' && metalCode
      ? METAL_YAHOO_SYMBOLS[metalCode].yahoo
      : category === 'crypto'
        ? `${normalizeCryptoBaseSymbol(symbol)}-EUR`
        : normalizeSymbol(symbol, category).yahooCandidates[0] ?? symbol;

  try {
    const data = await nativeGet<YahooChart>('Yahoo Finance', `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(target)}?interval=${cfg.interval}&range=${cfg.range}`);
    const res = data.chart?.result?.[0];
    const ts = res?.timestamp ?? [];
    const closes = res?.indicators?.quote?.[0]?.close ?? [];
    const timestamps: number[] = [];
    const values: number[] = [];
    for (let i = 0; i < Math.min(ts.length, closes.length); i += 1) {
      const c = closes[i];
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        timestamps.push(ts[i]);
        values.push(c);
      }
    }
    return { timestamps, values, currency: res?.meta?.currency ?? 'EUR', source: 'Yahoo Finance (Nativo)' };
  } catch {
    return { timestamps: [], values: [], currency: 'EUR', source: 'Sin histórico' };
  }
}

export function nativeGetApiHealth(): ApiHealthResponse {
  const providers: ProviderHealth[] = PROVIDERS.map((name) => {
    const s = stats.get(name)!;
    return {
      provider: name,
      ok: s.ok,
      lastSuccess: s.lastSuccess,
      lastError: s.lastError,
      errorMessage: s.errorMessage,
      avgLatencyMs: s.reqs > 0 ? Math.round(s.totalMs / s.reqs) : 0,
      requests: s.reqs,
      failures: s.fails,
    };
  });
  return {
    timestamp: new Date().toISOString(),
    cacheEntries: cache.size,
    staleEntries: stale.size,
    providers,
  };
}
