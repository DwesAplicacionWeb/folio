export type AssetCategory = 'stock_etf' | 'fund' | 'crypto' | 'metal' | 'cash';

export type MetalCode = 'XAU' | 'XAG' | 'XPT' | 'XPD';
export type MetalUnit = 'grams' | 'troy_oz';
export type MetalType = 'physical' | 'etc';
export type FundSubtype = 'investment_fund' | 'pension_plan';

export type RateType = 'TAE' | 'TIN';
export type PayoutFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'irregular';
export type CashPayoutFrequency = 'monthly' | 'quarterly' | 'annual';

export type MarketStatus = 'live' | 'closed' | 'cached' | 'stale' | 'manual' | 'error';

export type TimeRange = '1D' | '1S' | '1M' | '1A' | 'Todo';

export interface DividendOverride {
  annualPerShare: number;
  frequency: PayoutFrequency;
  nextExDate?: string; // ISO YYYY-MM-DD
  nextPayDate?: string; // ISO YYYY-MM-DD
}

export interface Holding {
  id: string;
  category: AssetCategory;
  name: string;
  symbol: string;
  isin?: string;
  morningstarId?: string;
  exchange?: string;
  currency: string; // Asset trading currency (e.g. 'EUR', 'USD', 'GBP')
  quantity: number; // Shares, units, crypto coins, grams/oz, or cash balance in EUR
  avgBuyPrice: number; // Average purchase price per unit in `currency` (for physical metal: per unit in `currency`, for cash: 1)
  manualPrice?: number;
  useManualPrice?: boolean;
  logoUrl?: string; // optional direct image URL or company domain (e.g. redeia.com)
  notes?: string;
  createdAt: string;
  updatedAt: string;

  // Stock / ETF
  withholdingTaxPct?: number;
  dividendOverride?: DividendOverride;

  // Fund
  navDate?: string;
  fundSubtype?: FundSubtype;

  // Crypto
  coinId?: string;
  quotePair?: string;

  // Metal
  metalType?: MetalType;
  metalCode?: MetalCode;
  unit?: MetalUnit;
  purity?: number; // per-mille, e.g. 999.9, 916.7, 750

  // Cash / Remunerated Account
  bankName?: string;
  rateType?: RateType;
  annualRatePct?: number;
  remuneratedCap?: number; // optional max remunerated balance in EUR
  payoutFrequency?: CashPayoutFrequency;
  payoutDay?: number; // 1-31
  cashWithholdingPct?: number; // undefined -> use global IRPF
  autoCreditInterest?: boolean; // default true when annualRatePct > 0
  creditInterestNet?: boolean; // default true (applies IRPF)
  lastInterestCreditedDate?: string; // ISO YYYY-MM-DD
}

export type TransactionType = 'buy' | 'sell' | 'contribution' | 'interest';

export interface Transaction {
  id: string;
  holdingId: string;
  type: TransactionType;
  date: string; // ISO YYYY-MM-DD
  quantity: number;
  pricePerUnit: number;
  fees?: number;
  currency: string;
  notes?: string;
  createdAt: string;
}

export interface DividendEventRecord {
  date: string; // ISO YYYY-MM-DD
  amount: number; // per share in asset currency
}

export interface DividendData {
  annualPerShare: number;
  yieldPct: number;
  frequency: PayoutFrequency;
  lastExDate?: string;
  nextExDate?: string;
  nextPayDate?: string;
  history: DividendEventRecord[];
}

export interface QuoteData {
  symbol: string; // original holding symbol
  resolvedSymbol: string;
  price: number;
  previousClose: number;
  changePct24h: number;
  currency: string;
  name?: string;
  source: string;
  marketStatus: MarketStatus;
  updatedAt: string;
  priceDate?: string;
  error?: string;
  dividend?: DividendData;
}

export interface HoldingValuation {
  holdingId: string;
  valueEur: number;
  costEur: number;
  pnlEur: number;
  pnlPct: number;
  dailyChangeEur: number;
  dailyChangePct: number;
  unitPriceEur: number;
  unitPriceNative: number;
  currency: string;
  source: string;
  marketStatus: MarketStatus;
  updatedAt?: string;
  dividendAnnualGrossEur: number;
  dividendAnnualNetEur: number;
  interestAnnualGrossEur: number;
  interestAnnualNetEur: number;
  dividendYieldPct: number;
  yieldOnCostPct: number;
}

export interface IncomeEvent {
  id: string;
  holdingId: string;
  holdingName: string;
  symbol: string;
  category: AssetCategory;
  type: 'dividend' | 'interest';
  eventKind: 'ex_dividend' | 'payout';
  date: string; // ISO YYYY-MM-DD
  grossEur: number;
  netEur: number;
  withholdingEur: number;
  irpfEur: number;
}

export interface MonthlyIncomePoint {
  monthKey: string; // YYYY-MM
  label: string; // e.g. "Ene", "Feb"
  dividendsGross: number;
  dividendsNet: number;
  interestGross: number;
  interestNet: number;
  totalGross: number;
  totalNet: number;
}

export interface IncomeSummary {
  monthly: MonthlyIncomePoint[];
  upcomingEvents: IncomeEvent[];
  annualDividendsGross: number;
  annualDividendsNet: number;
  annualInterestGross: number;
  annualInterestNet: number;
  annualTotalGross: number;
  annualTotalNet: number;
  monthlyAvgGross: number;
  monthlyAvgNet: number;
  dailyAvgGross: number;
  dailyAvgNet: number;
  portfolioYieldGrossPct: number;
  portfolioYieldNetPct: number;
  portfolioYocGrossPct: number;
  portfolioYocNetPct: number;
}

export interface PortfolioSnapshot {
  date: string; // YYYY-MM-DD
  totalValueEur: number;
  totalCostEur: number;
}

export interface ProviderHealth {
  provider: string;
  ok: boolean;
  lastSuccess?: string;
  lastError?: string;
  errorMessage?: string;
  avgLatencyMs: number;
  requests: number;
  failures: number;
}

export interface ApiHealthResponse {
  timestamp: string;
  cacheEntries: number;
  staleEntries: number;
  providers: ProviderHealth[];
}

export interface SearchResultItem {
  symbol: string;
  resolvedSymbol: string;
  name: string;
  category: AssetCategory;
  exchange?: string;
  currency: string;
  isin?: string;
  morningstarId?: string;
  metalCode?: MetalCode;
  metalType?: MetalType;
  coinId?: string;
  source: string;
  pricePreview?: number;
}

export type SyncBackendMode = 'auto' | 'firestore' | 'lan' | 'off';

export interface AppSettings {
  baseCurrency: 'EUR';
  theme: 'dark' | 'light';
  irpfPct: number;
  defaultWithholdingPct: number;
  refreshIntervalSec: number;
  incomeDisplayMode: 'net' | 'gross';
  portfolioCode: string;
  isDemoData: boolean;
  syncMode: SyncBackendMode;
  hideAmounts: boolean;
}

export interface PortfolioBackup {
  version: 1;
  exportedAt: string;
  holdings: Holding[];
  transactions: Transaction[];
  snapshots: PortfolioSnapshot[];
  settings: Partial<AppSettings>;
}

export type ActiveTab = 'portfolio' | 'income' | 'add' | 'settings';

export type FxRates = Record<string, number>; // units of currency per 1 EUR (e.g. { EUR: 1, USD: 1.08 })
