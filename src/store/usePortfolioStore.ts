import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  ApiHealthResponse,
  AppSettings,
  FxRates,
  Holding,
  PortfolioBackup,
  PortfolioSnapshot,
  QuoteData,
  SyncBackendMode,
  Transaction,
} from '../types/portfolio.ts';
import type { SyncStatus, SyncedPortfolioData } from '../lib/sync/types.ts';
import {
  DEFAULT_FX_RATES,
  applyTransactionToHolding,
  calculateDividendTax,
  getPeriodicInterestRate,
  processDueCashInterest,
  valuateHolding,
} from '../lib/finance.ts';
import { generatePortfolioCode, isValidPortfolioCode, normalizePortfolioCode } from '../lib/portfolioCode.ts';
import { buildSeedPortfolio } from '../data/seedPortfolio.ts';
import { toIsoDate } from '../lib/format.ts';

function createId(prefix: string): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

const seed = buildSeedPortfolio();

const defaultSettings: AppSettings = {
  baseCurrency: 'EUR',
  theme: 'dark',
  irpfPct: 19,
  defaultWithholdingPct: 15,
  refreshIntervalSec: 60,
  incomeDisplayMode: 'net',
  portfolioCode: generatePortfolioCode(),
  isDemoData: true,
  syncMode: 'auto',
  hideAmounts: false,
};

interface PortfolioState {
  holdings: Holding[];
  transactions: Transaction[];
  quotes: Record<string, QuoteData>;
  fxRates: FxRates;
  fxSource: string;
  snapshots: PortfolioSnapshot[];
  settings: AppSettings;
  apiHealth: ApiHealthResponse | null;
  lastSyncAt: string | null;
  lastFundSyncAt: string | null;
  isRefreshing: boolean;
  lastError: string | null;

  // Sync metadata (Phase 2)
  syncRevision: number;
  lastLocalMutationAt: number;
  syncStatus: SyncStatus;
  syncBackendName: string;
  syncError: string | null;
  lastCloudSyncAt: string | null;

  // Actions
  addHolding: (holding: Omit<Holding, 'id' | 'createdAt' | 'updatedAt'>) => Holding;
  updateHolding: (id: string, patch: Partial<Holding>) => void;
  deleteHolding: (id: string) => void;
  recordTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'>) => void;
  processPendingCashInterest: (asOfDate?: Date) => number;
  creditCashInterestNow: (holdingId: string) => number;
  setManualPrice: (id: string, price: number | undefined, useManual: boolean) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setQuotesAndFx: (payload: {
    quotes?: Record<string, QuoteData>;
    fxRates?: FxRates;
    fxSource?: string;
    includedFunds?: boolean;
  }) => void;
  setApiHealth: (health: ApiHealthResponse | null) => void;
  setRefreshing: (isRefreshing: boolean) => void;
  setLastError: (error: string | null) => void;
  recordDailySnapshot: () => void;

  // Sync actions
  setSyncMeta: (patch: Partial<{
    syncStatus: SyncStatus;
    syncBackendName: string;
    syncError: string | null;
    syncRevision: number;
    lastCloudSyncAt: string | null;
  }>) => void;
  setSyncMode: (mode: SyncBackendMode) => void;
  applyRemoteSyncData: (data: SyncedPortfolioData, revision: number, updatedAt: string) => void;

  // Backup / Sync code
  exportBackupJson: () => string;
  importBackupJson: (jsonText: string) => { ok: boolean; message: string };
  exportHoldingsCsv: () => string;
  clearPortfolio: () => void;
  loadDemoPortfolio: () => void;
  regeneratePortfolioCode: () => string;
  linkPortfolioCode: (rawCode: string) => { ok: boolean; message: string };
}

export const usePortfolioStore = create<PortfolioState>()(
  persist(
    (set, get) => ({
      holdings: seed.holdings,
      transactions: seed.transactions,
      quotes: {},
      fxRates: DEFAULT_FX_RATES,
      fxSource: 'Referencia inicial',
      snapshots: seed.snapshots,
      settings: defaultSettings,
      apiHealth: null,
      lastSyncAt: null,
      lastFundSyncAt: null,
      isRefreshing: false,
      lastError: null,

      syncRevision: 0,
      lastLocalMutationAt: 0,
      syncStatus: 'connecting',
      syncBackendName: 'Inicializando',
      syncError: null,
      lastCloudSyncAt: null,

      addHolding: (input) => {
        const now = new Date().toISOString();
        const today = now.slice(0, 10);
        const cashDefaults =
          input.category === 'cash'
            ? {
                payoutFrequency: input.payoutFrequency ?? 'monthly',
                payoutDay: input.payoutDay ?? 1,
                autoCreditInterest: input.autoCreditInterest ?? true,
                creditInterestNet: input.creditInterestNet ?? true,
                lastInterestCreditedDate: input.lastInterestCreditedDate ?? today,
              }
            : {};

        const holding: Holding = {
          ...input,
          ...cashDefaults,
          id: createId('pos'),
          createdAt: now,
          updatedAt: now,
        };
        const tx: Transaction = {
          id: createId('tx'),
          holdingId: holding.id,
          type: holding.category === 'cash' ? 'contribution' : 'buy',
          date: today,
          quantity: holding.quantity,
          pricePerUnit: holding.category === 'cash' ? 1 : holding.avgBuyPrice,
          currency: holding.currency,
          notes: 'Alta inicial',
          createdAt: now,
        };
        set((state) => ({
          holdings: [...state.holdings, holding],
          transactions: [tx, ...state.transactions],
          settings: { ...state.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
        return holding;
      },

      updateHolding: (id, patch) => {
        const now = new Date().toISOString();
        set((state) => ({
          holdings: state.holdings.map((h) =>
            h.id === id ? { ...h, ...patch, updatedAt: now } : h,
          ),
          settings: { ...state.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
      },

      deleteHolding: (id) => {
        set((state) => {
          const nextQuotes = { ...state.quotes };
          delete nextQuotes[id];
          return {
            holdings: state.holdings.filter((h) => h.id !== id),
            transactions: state.transactions.filter((t) => t.holdingId !== id),
            quotes: nextQuotes,
            settings: { ...state.settings, isDemoData: false },
            lastLocalMutationAt: Date.now(),
          };
        });
      },

      recordTransaction: (txInput) => {
        const now = new Date().toISOString();
        const tx: Transaction = {
          ...txInput,
          id: createId('tx'),
          createdAt: now,
        };
        set((state) => ({
          holdings: state.holdings.map((h) =>
            h.id === tx.holdingId ? applyTransactionToHolding(h, tx) : h,
          ),
          transactions: [tx, ...state.transactions],
          settings: { ...state.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
      },

      processPendingCashInterest: (asOfDate = new Date()) => {
        const state = get();
        const result = processDueCashInterest(
          state.holdings,
          state.transactions,
          state.settings.irpfPct,
          asOfDate,
        );
        if (result.creditedCount > 0) {
          set({
            holdings: result.updatedHoldings,
            transactions: [...result.newTransactions.reverse(), ...state.transactions],
            lastLocalMutationAt: Date.now(),
          });
        }
        return result.creditedCount;
      },

      creditCashInterestNow: (holdingId) => {
        const state = get();
        const target = state.holdings.find((h) => h.id === holdingId && h.category === 'cash');
        if (!target || target.quantity <= 0) return 0;

        const ratePct = Math.max(0, target.annualRatePct ?? 0);
        if (ratePct <= 0) return 0;

        const cap = target.remuneratedCap && target.remuneratedCap > 0 ? target.remuneratedCap : Infinity;
        const remunerated = Math.min(target.quantity, cap);
        const rateType = target.rateType ?? 'TAE';
        const frequency = target.payoutFrequency ?? 'monthly';
        const periodicRate = getPeriodicInterestRate(ratePct, rateType, frequency);
        const gross = remunerated * periodicRate;
        const irpfPct = target.cashWithholdingPct ?? state.settings.irpfPct;
        const creditNet = target.creditInterestNet !== false;
        const tax = calculateDividendTax(gross, 0, irpfPct);
        const amount = Math.round((creditNet ? tax.netEur : tax.grossEur) * 100) / 100;
        if (amount <= 0) return 0;

        const now = new Date();
        const today = toIsoDate(now);
        const tx: Transaction = {
          id: createId('int'),
          holdingId: target.id,
          type: 'interest',
          date: today,
          quantity: amount,
          pricePerUnit: 1,
          currency: target.currency || 'EUR',
          notes: `Abono manual ${creditNet ? 'neto' : 'bruto'} (${ratePct}% ${rateType})`,
          createdAt: now.toISOString(),
        };

        set((prev) => ({
          holdings: prev.holdings.map((h) =>
            h.id === target.id
              ? {
                  ...applyTransactionToHolding(h, tx),
                  lastInterestCreditedDate: today,
                }
              : h,
          ),
          transactions: [tx, ...prev.transactions],
          settings: { ...prev.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
        return amount;
      },

      setManualPrice: (id, price, useManual) => {
        const now = new Date().toISOString();
        set((state) => ({
          holdings: state.holdings.map((h) =>
            h.id === id
              ? { ...h, manualPrice: price, useManualPrice: useManual, updatedAt: now }
              : h,
          ),
          settings: { ...state.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
      },

      updateSettings: (patch) => {
        const touchesSyncedTax =
          patch.irpfPct !== undefined ||
          patch.defaultWithholdingPct !== undefined ||
          patch.incomeDisplayMode !== undefined;
        set((state) => ({
          settings: { ...state.settings, ...patch },
          lastLocalMutationAt: touchesSyncedTax ? Date.now() : state.lastLocalMutationAt,
        }));
      },

      setQuotesAndFx: ({ quotes, fxRates, fxSource, includedFunds }) => {
        const now = new Date().toISOString();
        set((state) => ({
          quotes: quotes ? { ...state.quotes, ...quotes } : state.quotes,
          fxRates: fxRates ? { ...state.fxRates, ...fxRates, EUR: 1 } : state.fxRates,
          fxSource: fxSource ?? state.fxSource,
          lastSyncAt: now,
          lastFundSyncAt: includedFunds ? now : state.lastFundSyncAt,
          lastError: null,
        }));
        get().recordDailySnapshot();
      },

      setApiHealth: (apiHealth) => set({ apiHealth }),
      setRefreshing: (isRefreshing) => set({ isRefreshing }),
      setLastError: (lastError) => set({ lastError }),

      setSyncMeta: (patch) => set((state) => ({ ...state, ...patch })),

      setSyncMode: (syncMode) =>
        set((state) => ({
          settings: { ...state.settings, syncMode },
        })),

      applyRemoteSyncData: (data, revision, updatedAt) => {
        set((state) => ({
          holdings: Array.isArray(data.holdings) ? data.holdings : state.holdings,
          transactions: Array.isArray(data.transactions) ? data.transactions : state.transactions,
          snapshots: Array.isArray(data.snapshots) ? data.snapshots : state.snapshots,
          settings: {
            ...state.settings,
            ...(data.syncedSettings ?? {}),
            isDemoData: false,
          },
          syncRevision: revision,
          lastCloudSyncAt: updatedAt,
          syncStatus: 'synced',
          syncError: null,
        }));
      },

      recordDailySnapshot: () => {
        const state = get();
        if (state.holdings.length === 0) return;
        let totalValueEur = 0;
        let totalCostEur = 0;
        for (const h of state.holdings) {
          const val = valuateHolding(h, state.quotes[h.id], state.fxRates, state.settings.irpfPct);
          totalValueEur += val.valueEur;
          totalCostEur += val.costEur;
        }
        const today = toIsoDate(new Date());
        const existing = state.snapshots.find((s) => s.date === today);
        if (
          existing &&
          Math.abs(existing.totalValueEur - totalValueEur) < 0.01 &&
          Math.abs(existing.totalCostEur - totalCostEur) < 0.01
        ) {
          return;
        }
        const nextSnapshots = [
          ...state.snapshots.filter((s) => s.date !== today),
          { date: today, totalValueEur, totalCostEur },
        ].sort((a, b) => a.date.localeCompare(b.date));

        set({ snapshots: nextSnapshots.slice(-1825) });
      },

      exportBackupJson: () => {
        const state = get();
        const backup: PortfolioBackup = {
          version: 1,
          exportedAt: new Date().toISOString(),
          holdings: state.holdings,
          transactions: state.transactions,
          snapshots: state.snapshots,
          settings: {
            baseCurrency: state.settings.baseCurrency,
            theme: state.settings.theme,
            irpfPct: state.settings.irpfPct,
            defaultWithholdingPct: state.settings.defaultWithholdingPct,
            refreshIntervalSec: state.settings.refreshIntervalSec,
            incomeDisplayMode: state.settings.incomeDisplayMode,
            portfolioCode: state.settings.portfolioCode,
            syncMode: state.settings.syncMode,
          },
        };
        return JSON.stringify(backup, null, 2);
      },

      importBackupJson: (jsonText) => {
        try {
          const parsed = JSON.parse(jsonText) as Partial<PortfolioBackup>;
          if (!parsed || !Array.isArray(parsed.holdings)) {
            return { ok: false, message: 'Formato inválido: falta la lista de posiciones.' };
          }
          set((state) => ({
            holdings: parsed.holdings as Holding[],
            transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
            snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : state.snapshots,
            settings: {
              ...state.settings,
              ...(parsed.settings ?? {}),
              isDemoData: false,
            },
            lastLocalMutationAt: Date.now(),
          }));
          return {
            ok: true,
            message: `Importadas ${parsed.holdings.length} posiciones correctamente.`,
          };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? `Error al leer JSON: ${err.message}` : 'JSON inválido',
          };
        }
      },

      exportHoldingsCsv: () => {
        const state = get();
        const header = [
          'Categoria',
          'Nombre',
          'Simbolo',
          'ISIN',
          'Cantidad',
          'PrecioMedio',
          'Moneda',
          'PrecioActualEUR',
          'ValorEUR',
          'CosteEUR',
          'PlusvaliaEUR',
          'PlusvaliaPct',
          'Fuente',
        ].join(';');

        const rows = state.holdings.map((h) => {
          const v = valuateHolding(h, state.quotes[h.id], state.fxRates, state.settings.irpfPct);
          return [
            h.category,
            `"${(h.name ?? '').replace(/"/g, '""')}"`,
            h.symbol,
            h.isin ?? '',
            h.quantity.toString().replace('.', ','),
            h.avgBuyPrice.toString().replace('.', ','),
            h.currency,
            v.unitPriceEur.toFixed(4).replace('.', ','),
            v.valueEur.toFixed(2).replace('.', ','),
            v.costEur.toFixed(2).replace('.', ','),
            v.pnlEur.toFixed(2).replace('.', ','),
            v.pnlPct.toFixed(2).replace('.', ','),
            `"${v.source}"`,
          ].join(';');
        });

        return [header, ...rows].join('\n');
      },

      clearPortfolio: () => {
        set((state) => ({
          holdings: [],
          transactions: [],
          quotes: {},
          snapshots: [],
          settings: { ...state.settings, isDemoData: false },
          lastLocalMutationAt: Date.now(),
        }));
      },

      loadDemoPortfolio: () => {
        const fresh = buildSeedPortfolio();
        set((state) => ({
          holdings: fresh.holdings,
          transactions: fresh.transactions,
          quotes: {},
          snapshots: fresh.snapshots,
          lastFundSyncAt: null,
          settings: { ...state.settings, isDemoData: true },
          lastLocalMutationAt: Date.now(),
        }));
      },

      regeneratePortfolioCode: () => {
        const nextCode = generatePortfolioCode();
        set((state) => ({
          settings: { ...state.settings, portfolioCode: nextCode },
          syncRevision: 0,
          lastCloudSyncAt: null,
        }));
        return nextCode;
      },

      linkPortfolioCode: (rawCode) => {
        const normalized = normalizePortfolioCode(rawCode);
        if (!isValidPortfolioCode(normalized)) {
          return {
            ok: false,
            message: 'Código no válido. Debe tener al menos 24 caracteres alfanuméricos sin 0/O/1/I.',
          };
        }
        set((state) => ({
          settings: { ...state.settings, portfolioCode: normalized },
          syncRevision: 0,
          lastCloudSyncAt: null,
        }));
        return {
          ok: true,
          message: 'Código vinculado. Sincronizando…',
        };
      },
    }),
    {
      name: 'patrimonio_v1',
      partialize: (state) => ({
        holdings: state.holdings,
        transactions: state.transactions,
        quotes: state.quotes,
        fxRates: state.fxRates,
        fxSource: state.fxSource,
        snapshots: state.snapshots,
        settings: state.settings,
        lastSyncAt: state.lastSyncAt,
        lastFundSyncAt: state.lastFundSyncAt,
        syncRevision: state.syncRevision,
        lastLocalMutationAt: state.lastLocalMutationAt,
      }),
    },
  ),
);
