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

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  storedAt: string;
}

const cache = new Map<string, CacheEntry<unknown>>();
const staleCache = new Map<string, { value: unknown; storedAt: string }>();

interface TelemetryAcc {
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
const telemetry = new Map<string, TelemetryAcc>();
for (const p of PROVIDERS) {
  telemetry.set(p, { provider: p, ok: true, totalLatencyMs: 0, requests: 0, failures: 0 });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

async function trackedFetch(provider: string, url: string, accept = 'application/json'): Promise<Response> {
  const acc = telemetry.get(provider)!;
  acc.requests += 1;
  const start = Date.now();
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
    });
    acc.totalLatencyMs += Date.now() - start;
    if (!res.ok) {
      acc.failures += 1;
      acc.ok = false;
      acc.lastError = new Date().toISOString();
      acc.errorMessage = `HTTP ${res.status}`;
      throw new Error(`${provider} HTTP ${res.status}`);
    }
    acc.ok = true;
    acc.lastSuccess = new Date().toISOString();
    acc.errorMessage = undefined;
    return res;
  } catch (err) {
    acc.totalLatencyMs += Date.now() - start;
    acc.failures += 1;
    acc.ok = false;
    acc.lastError = new Date().toISOString();
    acc.errorMessage = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  return entry && entry.expiresAt > Date.now() ? (entry.value as T) : null;
}

function getStale<T>(key: string): T | null {
  const entry = staleCache.get(key);
  return entry ? (entry.value as T) : null;
}

function setCached<T>(key: string, value: T, ttlMs: number): void {
  const storedAt = new Date().toISOString();
  cache.set(key, { value, expiresAt: Date.now() + ttlMs, storedAt });
  staleCache.set(key, { value, storedAt });
}

interface YahooChartResult {
  meta?: {
    symbol?: string;
    currency?: string;
    shortName?: string;
    longName?: string;
    regularMarketPrice?: number;
    chartPreviousClose?: number;
    previousClose?: number;
    regularMarketTime?: number;
    currentTradingPeriod?: { regular?: { start?: number; end?: number } };
  };
  timestamp?: number[];
  indicators?: { quote?: Array<{ close?: Array<number | null> }> };
  events?: { dividends?: Record<string, { amount: number; date: number }> };
}

function toIsoFromUnix(sec?: number): string | undefined {
  if (!sec || !Number.isFinite(sec)) return undefined;
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function inferFrequency(count: number): PayoutFrequency {
  if (count >= 10) return 'monthly';
  if (count >= 3 && count <= 5) return 'quarterly';
  if (count === 2) return 'semiannual';
  if (count === 1) return 'annual';
  return 'irregular';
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

function extractDividendData(
  divMap: Record<string, { amount: number; date: number }> | undefined,
  currentPrice: number,
): DividendData | undefined {
  if (!divMap) return undefined;
  const entries = Object.values(divMap)
    .filter((d) => Number.isFinite(d.amount) && d.amount > 0 && Number.isFinite(d.date))
    .sort((a, b) => a.date - b.date);
  if (entries.length === 0) return undefined;

  const oneYearAgo = Math.floor(Date.now() / 1000) - 370 * 86400;
  const ttm = entries.filter((e) => e.date >= oneYearAgo);
  const eff = ttm.length > 0 ? ttm : entries.slice(-1);
  const annualPerShare = eff.reduce((acc, e) => acc + e.amount, 0);
  const frequency = inferFrequency(eff.length);
  const lastExDate = toIsoFromUnix(entries[entries.length - 1].date);
  const nextExDate = lastExDate ? estimateNextDate(lastExDate, frequency) : undefined;
  let nextPayDate: string | undefined;
  if (nextExDate) {
    const dt = new Date(`${nextExDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + 14);
    nextPayDate = dt.toISOString().slice(0, 10);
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

async function fetchYahooChart(symbol: string, range = '1y', interval = '1d', includeDiv = true): Promise<YahooChartResult> {
  const params = new URLSearchParams({ interval, range });
  if (includeDiv) params.set('events', 'div');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params.toString()}`;
  const res = await trackedFetch('Yahoo Finance', url);
  const data = (await res.json()) as { chart?: { result?: YahooChartResult[] } };
  const result = data.chart?.result?.[0];
  if (!result?.meta) throw new Error(`Sin datos para ${symbol}`);
  return result;
}

function isMarketOpen(meta?: YahooChartResult['meta']): boolean {
  const reg = meta?.currentTradingPeriod?.regular;
  if (!reg?.start || !reg?.end) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return nowSec >= reg.start && nowSec <= reg.end;
}

async function handleFx(force: boolean): Promise<{ rates: FxRates; source: string; updatedAt: string }> {
  const key = 'fx:EUR';
  if (!force) {
    const hit = getCached<{ rates: FxRates; source: string; updatedAt: string }>(key);
    if (hit) return hit;
  }
  const pairs = ['USD', 'GBP', 'CHF', 'JPY', 'CAD', 'SEK', 'DKK', 'NOK'];
  try {
    const settled = await Promise.allSettled(
      pairs.map(async (curr) => {
        const res = await fetchYahooChart(`EUR${curr}=X`, '5d', '1d', false);
        const price = res.meta?.regularMarketPrice;
        if (!price || price <= 0) throw new Error(`FX inválido EUR${curr}=X`);
        return [curr, price] as const;
      }),
    );
    const rates: FxRates = { EUR: 1 };
    let okCount = 0;
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        rates[s.value[0]] = s.value[1];
        okCount += 1;
      }
    }
    if (rates.GBP) rates.GBX = rates.GBP * 100;
    if (okCount >= 3) {
      const payload = { rates, source: 'Yahoo Finance', updatedAt: new Date().toISOString() };
      setCached(key, payload, TTL_FX_MS);
      return payload;
    }
    throw new Error('Insuficientes pares FX');
  } catch {
    try {
      const res = await trackedFetch(
        'Frankfurter',
        'https://api.frankfurter.app/latest?from=EUR&to=USD,GBP,CHF,JPY,CAD,SEK,DKK,NOK',
      );
      const data = (await res.json()) as { rates?: Record<string, number> };
      const rates: FxRates = { EUR: 1, ...(data.rates ?? {}) };
      if (rates.GBP) rates.GBX = rates.GBP * 100;
      const payload = { rates, source: 'Frankfurter (BCE)', updatedAt: new Date().toISOString() };
      setCached(key, payload, TTL_FX_MS * 5);
      return payload;
    } catch {
      return (
        getStale(key) ?? {
          rates: { EUR: 1, USD: 1.08, GBP: 0.85, GBX: 85, CHF: 0.94, JPY: 165 },
          source: 'Referencia offline',
          updatedAt: new Date().toISOString(),
        }
      );
    }
  }
}

async function fetchFtFund(ftSymbol: string, originalSymbol: string): Promise<QuoteData> {
  const url = `https://markets.ft.com/data/funds/tearsheet/summary?s=${encodeURIComponent(ftSymbol)}`;
  const res = await trackedFetch('FT Markets', url, 'text/html,application/xhtml+xml');
  const html = await res.text();
  const match =
    html.match(/Price\s*\(([A-Z]{3})\)\s*<\/span>\s*<span[^>]*class="[^"]*mod-ui-data-list__value[^"]*"[^>]*>\s*([\d,]+(?:\.\d+)?)/i) ??
    html.match(/<span[^>]*class="[^"]*mod-ui-data-list__label[^"]*"[^>]*>\s*Price\s*\(([A-Z]{3})\).*?<span[^>]*class="[^"]*mod-ui-data-list__value[^"]*"[^>]*>\s*([\d,]+(?:\.\d+)?)/is);
  if (!match) throw new Error(`VL no encontrado en FT para ${ftSymbol}`);
  const price = Number.parseFloat(match[2].replace(/,/g, ''));
  return {
    symbol: originalSymbol,
    resolvedSymbol: ftSymbol,
    price,
    previousClose: price,
    changePct24h: 0,
    currency: match[1].toUpperCase(),
    source: 'FT Markets',
    marketStatus: 'closed',
    updatedAt: new Date().toISOString(),
    priceDate: new Date().toISOString().slice(0, 10),
  };
}

async function resolveQuote(
  item: { id: string; symbol: string; category: AssetCategory; coinId?: string; metalType?: 'physical' | 'etc'; metalCode?: MetalCode; isin?: string },
  force: boolean,
): Promise<QuoteData> {
  if (item.category === 'crypto') {
    const base = normalizeCryptoBaseSymbol(item.symbol);
    const key = `quote:crypto:${base}`;
    if (!force) {
      const hit = getCached<QuoteData>(key);
      if (hit) return { ...hit, symbol: item.symbol, marketStatus: 'live' };
    }
    try {
      const pair = `${base}EUR`;
      const res = await trackedFetch('Binance', `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(pair)}`);
      const d = (await res.json()) as { lastPrice?: string; prevClosePrice?: string; priceChangePercent?: string };
      const price = Number.parseFloat(d.lastPrice ?? '');
      if (Number.isFinite(price) && price > 0) {
        const q: QuoteData = {
          symbol: item.symbol,
          resolvedSymbol: pair,
          price,
          previousClose: Number.parseFloat(d.prevClosePrice ?? '') || price,
          changePct24h: Number.parseFloat(d.priceChangePercent ?? '') || 0,
          currency: 'EUR',
          source: 'Binance',
          marketStatus: 'live',
          updatedAt: new Date().toISOString(),
        };
        setCached(key, q, TTL_CONTINUOUS_MS);
        return q;
      }
    } catch {
      // Fallback to CoinGecko
    }
    const id = item.coinId ?? COMMON_CRYPTO_COINGECKO_IDS[base];
    if (id) {
      try {
        const res = await trackedFetch('CoinGecko', `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=eur&include_24hr_change=true`);
        const data = (await res.json()) as Record<string, { eur?: number; eur_24h_change?: number }>;
        const price = data[id]?.eur;
        if (price && price > 0) {
          const pct = data[id]?.eur_24h_change ?? 0;
          const q: QuoteData = {
            symbol: item.symbol,
            resolvedSymbol: id,
            price,
            previousClose: 1 + pct / 100 > 0 ? price / (1 + pct / 100) : price,
            changePct24h: pct,
            currency: 'EUR',
            source: 'CoinGecko',
            marketStatus: 'live',
            updatedAt: new Date().toISOString(),
          };
          setCached(key, q, TTL_CONTINUOUS_MS);
          return q;
        }
      } catch {
        // ignore
      }
    }
    return getStale<QuoteData>(key) ?? {
      symbol: item.symbol,
      resolvedSymbol: base,
      price: 0,
      previousClose: 0,
      changePct24h: 0,
      currency: 'EUR',
      source: 'Binance / CoinGecko',
      marketStatus: 'error',
      updatedAt: new Date().toISOString(),
      error: 'Cripto no disponible',
    };
  }

  if (item.category === 'metal' && (item.metalType ?? 'physical') === 'physical') {
    const code: MetalCode = item.metalCode ?? (isMetalCode(item.symbol.toUpperCase()) ? (item.symbol.toUpperCase() as MetalCode) : 'XAU');
    const meta = METAL_YAHOO_SYMBOLS[code];
    const key = `quote:metal:${code}`;
    if (!force) {
      const hit = getCached<QuoteData>(key);
      if (hit) return { ...hit, symbol: item.symbol };
    }
    try {
      const res = await fetchYahooChart(meta.yahoo, '5d', '1d', false);
      const closes = (res.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const price = res.meta?.regularMarketPrice ?? closes[closes.length - 1];
      if (!price) throw new Error('Sin spot');
      const prev = closes.length >= 2 ? closes[closes.length - 2] : price;
      const q: QuoteData = {
        symbol: item.symbol,
        resolvedSymbol: meta.yahoo,
        price,
        previousClose: prev,
        changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
        currency: res.meta?.currency ?? 'USD',
        name: meta.name,
        source: 'Yahoo Finance (Spot/Fut)',
        marketStatus: isMarketOpen(res.meta) ? 'live' : 'closed',
        updatedAt: new Date().toISOString(),
        priceDate: toIsoFromUnix(res.meta?.regularMarketTime),
      };
      setCached(key, q, TTL_CONTINUOUS_MS);
      return q;
    } catch {
      return getStale<QuoteData>(key) ?? {
        symbol: item.symbol,
        resolvedSymbol: meta.yahoo,
        price: 0,
        previousClose: 0,
        changePct24h: 0,
        currency: 'USD',
        source: 'Yahoo Finance',
        marketStatus: 'error',
        updatedAt: new Date().toISOString(),
      };
    }
  }

  // Stock / ETF / Fund
  const norm = normalizeSymbol(item.isin ?? item.symbol, item.category);
  const key = `quote:${item.category}:${norm.isin ?? norm.morningstarId ?? norm.clean}`;
  if (!force) {
    const hit = getCached<QuoteData>(key);
    if (hit) return { ...hit, symbol: item.symbol, marketStatus: hit.marketStatus === 'live' ? 'live' : 'cached' };
  }
  const ttl = item.category === 'fund' ? TTL_FUND_MS : TTL_CONTINUOUS_MS;
  for (const sym of norm.yahooCandidates) {
    try {
      const res = await fetchYahooChart(sym, item.category === 'fund' ? '1mo' : '1y', '1d', item.category !== 'fund');
      const closes = (res.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
      const price = res.meta?.regularMarketPrice ?? closes[closes.length - 1];
      if (!price) continue;
      let prev = price;
      if (closes.length >= 2) {
        const lastClose = closes[closes.length - 1];
        prev = Math.abs(lastClose - price) / price < 0.0005 ? closes[closes.length - 2] : lastClose;
      }
      const q: QuoteData = {
        symbol: item.symbol,
        resolvedSymbol: sym,
        price,
        previousClose: prev,
        changePct24h: prev > 0 ? ((price - prev) / prev) * 100 : 0,
        currency: res.meta?.currency ?? norm.knownCurrency ?? 'EUR',
        name: norm.knownName ?? res.meta?.shortName ?? res.meta?.longName ?? sym,
        source: 'Yahoo Finance',
        marketStatus: item.category === 'fund' ? 'closed' : isMarketOpen(res.meta) ? 'live' : 'closed',
        updatedAt: new Date().toISOString(),
        priceDate: toIsoFromUnix(res.meta?.regularMarketTime),
        dividend: item.category !== 'fund' ? extractDividendData(res.events?.dividends, price) : undefined,
      };
      setCached(key, q, ttl);
      return q;
    } catch {
      // try next candidate
    }
  }
  if (item.category === 'fund') {
    for (const ftSym of norm.ftCandidates) {
      try {
        const q = await fetchFtFund(ftSym, item.symbol);
        q.name = norm.knownName ?? q.name ?? item.symbol;
        setCached(key, q, TTL_FUND_MS);
        return q;
      } catch {
        // try next
      }
    }
  }
  return getStale<QuoteData>(key) ?? {
    symbol: item.symbol,
    resolvedSymbol: norm.clean,
    price: 0,
    previousClose: 0,
    changePct24h: 0,
    currency: norm.knownCurrency ?? 'EUR',
    source: 'Yahoo / FT',
    marketStatus: 'error',
    updatedAt: new Date().toISOString(),
    error: 'No disponible',
  };
}

async function handleSearch(q: string, category?: AssetCategory): Promise<SearchResultItem[]> {
  const key = `search:${category ?? 'all'}:${q.toLowerCase()}`;
  const hit = getCached<SearchResultItem[]>(key);
  if (hit) return hit;

  const items: SearchResultItem[] = [];
  const lower = q.toLowerCase();
  if (!category || category === 'fund') {
    const kf = findKnownFund(q);
    if (kf) {
      items.push({ symbol: kf.isin ?? `${kf.morningstarId}.MC`, resolvedSymbol: kf.yahooCandidates[0], name: kf.name, category: 'fund', currency: kf.currency, isin: kf.isin, morningstarId: kf.morningstarId, source: 'Registro fondos' });
    } else {
      for (const f of KNOWN_FUNDS) {
        if (f.name.toLowerCase().includes(lower) || f.isin?.toLowerCase().includes(lower)) {
          items.push({ symbol: f.isin ?? `${f.morningstarId}.MC`, resolvedSymbol: f.yahooCandidates[0], name: f.name, category: 'fund', currency: f.currency, isin: f.isin, morningstarId: f.morningstarId, source: 'Registro fondos' });
        }
      }
    }
  }

  if (category === 'metal') {
    for (const code of Object.keys(METAL_YAHOO_SYMBOLS) as MetalCode[]) {
      items.push({ symbol: code, resolvedSymbol: METAL_YAHOO_SYMBOLS[code].yahoo, name: METAL_YAHOO_SYMBOLS[code].name, category: 'metal', currency: 'USD', metalCode: code, metalType: 'physical', source: 'Spot integrado' });
    }
  }

  if (category !== 'crypto' && q) {
    try {
      const norm = normalizeSymbol(q, category);
      const res = await trackedFetch('Yahoo Finance', `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(norm.isin ?? norm.morningstarId ?? norm.clean)}&quotesCount=10&newsCount=0`);
      const data = (await res.json()) as { quotes?: Array<{ symbol?: string; shortname?: string; longname?: string; quoteType?: string; exchDisp?: string }> };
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

  setCached(key, items.slice(0, 12), TTL_SEARCH_MS);
  return items.slice(0, 12);
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/market/fx' && request.method === 'GET') {
        const force = url.searchParams.get('force') === '1';
        return jsonResponse(await handleFx(force));
      }

      if (url.pathname === '/api/market/health' && request.method === 'GET') {
        const providers: ProviderHealth[] = PROVIDERS.map((name) => {
          const a = telemetry.get(name)!;
          return {
            provider: name,
            ok: a.ok,
            lastSuccess: a.lastSuccess,
            lastError: a.lastError,
            errorMessage: a.errorMessage,
            avgLatencyMs: a.requests > 0 ? Math.round(a.totalLatencyMs / a.requests) : 0,
            requests: a.requests,
            failures: a.failures,
          };
        });
        const health: ApiHealthResponse = {
          timestamp: new Date().toISOString(),
          cacheEntries: cache.size,
          staleEntries: staleCache.size,
          providers,
        };
        return jsonResponse(health);
      }

      if (url.pathname === '/api/market/search' && request.method === 'GET') {
        const q = url.searchParams.get('q') ?? '';
        const cat = (url.searchParams.get('category') || undefined) as AssetCategory | undefined;
        return jsonResponse({ items: await handleSearch(q, cat) });
      }

      if (url.pathname === '/api/market/quotes' && request.method === 'POST') {
        const body = (await request.json()) as {
          items?: Array<{ id: string; symbol: string; category: AssetCategory; coinId?: string; metalType?: 'physical' | 'etc'; metalCode?: MetalCode; isin?: string }>;
          force?: boolean;
        };
        const quotes: Record<string, QuoteData> = {};
        const items = Array.isArray(body.items) ? body.items : [];
        await Promise.allSettled(
          items.map(async (item) => {
            if (item.category === 'cash') return;
            quotes[item.id] = await resolveQuote(item, Boolean(body.force));
          }),
        );
        return jsonResponse({ quotes, updatedAt: new Date().toISOString() });
      }

      if (url.pathname === '/api/market/history' && request.method === 'GET') {
        const symbol = url.searchParams.get('symbol') ?? '';
        const category = (url.searchParams.get('category') ?? 'stock_etf') as AssetCategory;
        const range = (url.searchParams.get('range') ?? '1M') as TimeRange;
        const metalCode = (url.searchParams.get('metalCode') || undefined) as MetalCode | undefined;
        const key = `history:${category}:${metalCode ?? symbol}:${range}`;
        const hit = getCached(key);
        if (hit) return jsonResponse(hit);

        const yMap: Record<TimeRange, { range: string; interval: string; ttl: number }> = {
          '1D': { range: '1d', interval: '5m', ttl: TTL_HISTORY_INTRADAY_MS },
          '1S': { range: '5d', interval: '30m', ttl: TTL_HISTORY_INTRADAY_MS },
          '1M': { range: '1mo', interval: '1d', ttl: TTL_HISTORY_DAILY_MS },
          '1A': { range: '1y', interval: '1d', ttl: TTL_HISTORY_DAILY_MS },
          Todo: { range: '5y', interval: '1wk', ttl: TTL_HISTORY_DAILY_MS },
        };
        const cfg = yMap[range] ?? yMap['1M'];
        const target =
          category === 'metal' && metalCode
            ? METAL_YAHOO_SYMBOLS[metalCode].yahoo
            : category === 'crypto'
              ? `${normalizeCryptoBaseSymbol(symbol)}-EUR`
              : normalizeSymbol(symbol, category).yahooCandidates[0] ?? symbol;

        const res = await fetchYahooChart(target, cfg.range, cfg.interval, false);
        const ts = res.timestamp ?? [];
        const closes = res.indicators?.quote?.[0]?.close ?? [];
        const timestamps: number[] = [];
        const values: number[] = [];
        for (let i = 0; i < Math.min(ts.length, closes.length); i += 1) {
          const c = closes[i];
          if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
            timestamps.push(ts[i]);
            values.push(c);
          }
        }
        const out = { timestamps, values, currency: res.meta?.currency ?? 'EUR', source: 'Yahoo Finance' };
        setCached(key, out, cfg.ttl);
        return jsonResponse(out);
      }

      return jsonResponse({ error: 'Endpoint no encontrado' }, 404);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Error interno' }, 500);
    }
  },
};
