import { useEffect, useRef } from 'react';
import type {
  ApiHealthResponse,
  AssetCategory,
  FxRates,
  Holding,
  MetalCode,
  QuoteData,
  SearchResultItem,
  TimeRange,
} from '../types/portfolio.ts';
import { usePortfolioStore } from '../store/usePortfolioStore.ts';
import { apiUrl, getApiBaseUrl, isNativeCapacitor } from './apiBase.ts';
import {
  nativeFetchFxRates,
  nativeFetchHistory,
  nativeFetchQuotesBatch,
  nativeGetApiHealth,
  nativeSearchAssets,
} from './nativeMarketClient.ts';

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

function useNativeDirectMode(): boolean {
  return isNativeCapacitor() && !getApiBaseUrl();
}

export async function fetchFxRates(force = false): Promise<{ rates: FxRates; source: string; updatedAt: string }> {
  if (useNativeDirectMode()) {
    return nativeFetchFxRates(force);
  }
  const res = await fetch(apiUrl(`/api/market/fx${force ? '?force=1' : ''}`));
  if (!res.ok) throw new Error(`Error FX (${res.status})`);
  return (await res.json()) as { rates: FxRates; source: string; updatedAt: string };
}

export async function fetchQuotesBatch(
  holdings: Holding[],
  force = false,
): Promise<Record<string, QuoteData>> {
  if (useNativeDirectMode()) {
    return nativeFetchQuotesBatch(holdings, force);
  }
  const items = holdings
    .filter((h) => h.category !== 'cash')
    .map((h) => ({
      id: h.id,
      symbol: h.symbol,
      category: h.category,
      coinId: h.coinId,
      metalType: h.metalType,
      metalCode: h.metalCode,
      isin: h.isin,
    }));

  if (items.length === 0) return {};

  const res = await fetch(apiUrl('/api/market/quotes'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, force }),
  });
  if (!res.ok) throw new Error(`Error cotizaciones (${res.status})`);
  const data = (await res.json()) as { quotes: Record<string, QuoteData> };
  return data.quotes ?? {};
}

export async function searchMarketAssets(
  query: string,
  category?: AssetCategory,
): Promise<SearchResultItem[]> {
  if (useNativeDirectMode()) {
    return nativeSearchAssets(query, category);
  }
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (category) params.set('category', category);
  const res = await fetch(apiUrl(`/api/market/search?${params.toString()}`));
  if (!res.ok) return [];
  const data = (await res.json()) as { items?: SearchResultItem[] };
  return data.items ?? [];
}

export async function fetchAssetHistory(
  symbol: string,
  category: AssetCategory,
  range: TimeRange,
  metalCode?: MetalCode,
): Promise<{ timestamps: number[]; values: number[]; currency: string; source: string }> {
  if (useNativeDirectMode()) {
    return nativeFetchHistory(symbol, category, range, metalCode);
  }
  const params = new URLSearchParams({ symbol, category, range });
  if (metalCode) params.set('metalCode', metalCode);
  const res = await fetch(apiUrl(`/api/market/history?${params.toString()}`));
  if (!res.ok) return { timestamps: [], values: [], currency: 'EUR', source: 'Error' };
  return (await res.json()) as { timestamps: number[]; values: number[]; currency: string; source: string };
}

export async function fetchApiHealth(): Promise<ApiHealthResponse | null> {
  if (useNativeDirectMode()) {
    return nativeGetApiHealth();
  }
  try {
    const res = await fetch(apiUrl('/api/market/health'));
    if (!res.ok) return null;
    return (await res.json()) as ApiHealthResponse;
  } catch {
    return null;
  }
}

export async function refreshPortfolioMarketData(options?: {
  force?: boolean;
  includeFunds?: boolean;
}): Promise<void> {
  const store = usePortfolioStore.getState();
  if (store.isRefreshing) return;

  const force = Boolean(options?.force);
  const lastFundMs = store.lastFundSyncAt ? new Date(store.lastFundSyncAt).getTime() : 0;
  const fundsDue = Date.now() - lastFundMs > TWELVE_HOURS_MS;
  const hasMissingFundQuote = store.holdings.some(
    (h) => h.category === 'fund' && !store.quotes[h.id]?.price,
  );
  const includeFunds = Boolean(options?.includeFunds || force || fundsDue || hasMissingFundQuote);

  const targets = store.holdings.filter((h) => {
    if (h.category === 'cash') return false;
    if (h.category === 'fund' && !includeFunds) return false;
    return true;
  });

  store.setRefreshing(true);
  try {
    const [fxRes, quotesRes] = await Promise.allSettled([
      fetchFxRates(force),
      fetchQuotesBatch(targets, force),
    ]);

    const fxPayload = fxRes.status === 'fulfilled' ? fxRes.value : null;
    const quotesPayload = quotesRes.status === 'fulfilled' ? quotesRes.value : undefined;

    store.setQuotesAndFx({
      quotes: quotesPayload,
      fxRates: fxPayload?.rates,
      fxSource: fxPayload?.source,
      includedFunds: includeFunds,
    });

    const health = await fetchApiHealth();
    store.setApiHealth(health);
  } catch (err) {
    store.setLastError(err instanceof Error ? err.message : 'Error al actualizar precios');
  } finally {
    usePortfolioStore.getState().setRefreshing(false);
  }
}

/**
 * React hook that keeps FX and continuous market quotes refreshed every 60s
 * while the tab/app is visible, and refreshes funds daily (or on manual trigger).
 */
export function useMarketPoller(): void {
  const refreshIntervalSec = usePortfolioStore((s) => s.settings.refreshIntervalSec);
  const holdingsCount = usePortfolioStore((s) => s.holdings.length);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (holdingsCount === 0) return;

    void refreshPortfolioMarketData({ includeFunds: true });

    const intervalMs = Math.max(30, refreshIntervalSec || 60) * 1000;
    timerRef.current = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshPortfolioMarketData({ includeFunds: false });
      }
    }, intervalMs);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const lastMs = usePortfolioStore.getState().lastSyncAt
          ? new Date(usePortfolioStore.getState().lastSyncAt as string).getTime()
          : 0;
        if (Date.now() - lastMs >= 30_000) {
          void refreshPortfolioMarketData({ includeFunds: false });
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshIntervalSec, holdingsCount]);
}
