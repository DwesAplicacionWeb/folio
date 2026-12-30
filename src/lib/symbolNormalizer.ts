import type { AssetCategory, MetalCode } from '../types/portfolio.ts';

export interface KnownFundEntry {
  isin?: string;
  morningstarId: string;
  name: string;
  currency: string;
  yahooCandidates: string[];
  ftCandidates: string[];
}

/**
 * Known European mutual funds & Spanish pension plans mapped to their
 * reliable Yahoo Finance / Morningstar / Financial Times identifiers.
 */
export const KNOWN_FUNDS: KnownFundEntry[] = [
  {
    isin: 'IE00BYX5MX67',
    morningstarId: '0P0001CLDM',
    name: 'Fidelity S&P 500 Index Fund P-ACC-EUR',
    currency: 'EUR',
    yahooCandidates: ['0P0001CLDM.F', '0P0001CLDM.IR', '0P0001CLDM.DE', '0P0001CLDM.MC'],
    ftCandidates: ['IE00BYX5MX67:EUR', 'IE00BYX5MX67'],
  },
  {
    isin: 'IE00BYX5M476',
    morningstarId: '0P0001CJGK',
    name: 'Fidelity MSCI Emerging Markets Index Fund P-ACC-EUR',
    currency: 'EUR',
    yahooCandidates: ['0P0001CJGK.F', '0P0001CJGK.IR', '0P0001CJGK.DE', '0P0001CJGK.MC'],
    ftCandidates: ['IE00BYX5M476:EUR', 'IE00BYX5M476'],
  },
  {
    morningstarId: '0P0001LIG7',
    name: 'MyInvestor Indexado Global PP',
    currency: 'EUR',
    yahooCandidates: ['0P0001LIG7.F', '0P0001LIG7.MC', '0P0001LIG7.DE', '0P0001LIG7.IR'],
    ftCandidates: ['0P0001LIG7:EUR', '0P0001LIG7'],
  },
];

export const KNOWN_ETF_ALIASES: Record<string, { yahoo: string; isin?: string; name?: string; exchange?: string; currency?: string }> = {
  'URNU.XETRA': {
    yahoo: 'URNU.DE',
    isin: 'IE000NDWFGA5',
    name: 'Global X Uranium UCITS ETF',
    exchange: 'XETRA',
    currency: 'EUR',
  },
  'IE000NDWFGA5': {
    yahoo: 'URNU.DE',
    isin: 'IE000NDWFGA5',
    name: 'Global X Uranium UCITS ETF',
    exchange: 'XETRA',
    currency: 'EUR',
  },
};

export const EXCHANGE_SUFFIX_MAP: Record<string, string> = {
  '.XETRA': '.DE',
  '.XETR': '.DE',
  '.XETR.': '.DE',
  '.ETR': '.DE',
  '.FRA': '.F',
  '.BME': '.MC',
  '.XMAD': '.MC',
  '.MAD': '.MC',
  '.EPA': '.PA',
  '.XPAR': '.PA',
  '.AMS': '.AS',
  '.XAMS': '.AS',
  '.BIT': '.MI',
  '.MIL': '.MI',
  '.LSE': '.L',
  '.XLON': '.L',
  '.SWX': '.SW',
  '.SIX': '.SW',
  '.BRU': '.BR',
  '.LIS': '.LS',
  '.HEL': '.HE',
  '.STO': '.ST',
  '.CPH': '.CO',
  '.OSL': '.OL',
};

export const METAL_YAHOO_SYMBOLS: Record<MetalCode, { yahoo: string; name: string; defaultPurity: number }> = {
  XAU: { yahoo: 'GC=F', name: 'Oro físico (XAU)', defaultPurity: 999.9 },
  XAG: { yahoo: 'SI=F', name: 'Plata física (XAG)', defaultPurity: 999.0 },
  XPT: { yahoo: 'PL=F', name: 'Platino físico (XPT)', defaultPurity: 999.5 },
  XPD: { yahoo: 'PA=F', name: 'Paladio físico (XPD)', defaultPurity: 999.5 },
};

export const COMMON_CRYPTO_COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  ADA: 'cardano',
  XRP: 'ripple',
  BNB: 'binancecoin',
  DOGE: 'dogecoin',
  DOT: 'polkadot',
  LINK: 'chainlink',
  AVAX: 'avalanche-2',
  MATIC: 'matic-network',
  POL: 'polygon-ecosystem-token',
  LTC: 'litecoin',
  UNI: 'uniswap',
  ATOM: 'cosmos',
  NEAR: 'near',
  SUI: 'sui',
  ARB: 'arbitrum',
  OP: 'optimism',
  AAVE: 'aave',
  PEPE: 'pepe',
  USDT: 'tether',
  USDC: 'usd-coin',
};

export const ISIN_REGEX = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
export const MORNINGSTAR_ID_REGEX = /^0P[A-Z0-9]{8}$/i;

export interface NormalizedSymbolResult {
  raw: string;
  clean: string; // Uppercase trimmed, without .FUND
  yahooCandidates: string[];
  ftCandidates: string[];
  isIsin: boolean;
  isMorningstarId: boolean;
  isin?: string;
  morningstarId?: string;
  suggestedCategory?: AssetCategory;
  metalCode?: MetalCode;
  knownName?: string;
  knownCurrency?: string;
}

export function stripFundSuffix(input: string): { value: string; hadFundSuffix: boolean } {
  const upper = input.trim().toUpperCase();
  if (upper.endsWith('.FUND')) {
    return { value: upper.slice(0, -5), hadFundSuffix: true };
  }
  return { value: upper, hadFundSuffix: false };
}

export function findKnownFund(input: string): KnownFundEntry | undefined {
  const { value } = stripFundSuffix(input);
  const base = value.split('.')[0];
  return KNOWN_FUNDS.find(
    (entry) =>
      entry.isin === value ||
      entry.isin === base ||
      entry.morningstarId.toUpperCase() === value ||
      entry.morningstarId.toUpperCase() === base,
  );
}

export function isMetalCode(code: string): code is MetalCode {
  return code === 'XAU' || code === 'XAG' || code === 'XPT' || code === 'XPD';
}

export function normalizeSymbol(rawInput: string, category?: AssetCategory): NormalizedSymbolResult {
  const raw = rawInput.trim();
  const { value: stripped, hadFundSuffix } = stripFundSuffix(raw);

  // Direct metal code
  if (category === 'metal' && isMetalCode(stripped)) {
    const meta = METAL_YAHOO_SYMBOLS[stripped];
    return {
      raw,
      clean: stripped,
      yahooCandidates: [meta.yahoo],
      ftCandidates: [],
      isIsin: false,
      isMorningstarId: false,
      suggestedCategory: 'metal',
      metalCode: stripped,
      knownName: meta.name,
      knownCurrency: 'USD',
    };
  }

  // Known ETF alias (e.g. URNU.XETRA)
  const etfAlias = KNOWN_ETF_ALIASES[stripped];
  if (etfAlias) {
    return {
      raw,
      clean: etfAlias.yahoo,
      yahooCandidates: [etfAlias.yahoo],
      ftCandidates: etfAlias.isin ? [`${etfAlias.isin}:EUR`] : [],
      isIsin: ISIN_REGEX.test(stripped),
      isMorningstarId: false,
      isin: etfAlias.isin,
      suggestedCategory: 'stock_etf',
      knownName: etfAlias.name,
      knownCurrency: etfAlias.currency,
    };
  }

  // Known fund (e.g. IE00BYX5MX67.FUND, IE00BYX5M476.FUND, 0P0001LIG7.MC)
  const knownFund = findKnownFund(stripped);
  if (knownFund) {
    const preferred = stripped.includes('.')
      ? [stripped, ...knownFund.yahooCandidates.filter((c) => c !== stripped)]
      : [...knownFund.yahooCandidates];
    return {
      raw,
      clean: knownFund.isin ?? `${knownFund.morningstarId}.MC`,
      yahooCandidates: preferred,
      ftCandidates: knownFund.ftCandidates,
      isIsin: Boolean(knownFund.isin),
      isMorningstarId: true,
      isin: knownFund.isin,
      morningstarId: knownFund.morningstarId,
      suggestedCategory: 'fund',
      knownName: knownFund.name,
      knownCurrency: knownFund.currency,
    };
  }

  // Exchange suffix translation (e.g. ABC.XETRA -> ABC.DE)
  let clean = stripped;
  for (const [ext, yahooExt] of Object.entries(EXCHANGE_SUFFIX_MAP)) {
    if (clean.endsWith(ext) && ext !== '.XETR.') {
      clean = clean.slice(0, -ext.length) + yahooExt;
      break;
    }
  }

  const base = clean.split('.')[0];
  const isIsin = ISIN_REGEX.test(clean) || ISIN_REGEX.test(base);
  const isMorningstarId = MORNINGSTAR_ID_REGEX.test(base);

  if (isMorningstarId) {
    const yahooCandidates = clean.includes('.')
      ? [clean, `${base}.F`, `${base}.MC`, `${base}.DE`, `${base}.IR`]
      : [`${base}.F`, `${base}.MC`, `${base}.DE`, `${base}.IR`];
    return {
      raw,
      clean,
      yahooCandidates: Array.from(new Set(yahooCandidates)),
      ftCandidates: [`${base}:EUR`, base],
      isIsin: false,
      isMorningstarId: true,
      morningstarId: base,
      suggestedCategory: 'fund',
    };
  }

  if (isIsin || hadFundSuffix) {
    return {
      raw,
      clean: base,
      yahooCandidates: clean.includes('.') ? [clean, base] : [base],
      ftCandidates: [`${base}:EUR`, base, `${base}:USD`, `${base}:GBX`],
      isIsin,
      isMorningstarId: false,
      isin: isIsin ? base : undefined,
      suggestedCategory: 'fund',
    };
  }

  // Crypto ticker
  if (category === 'crypto') {
    const sym = base.replace(/-(EUR|USD|USDT)$/i, '').replace(/(EUR|USDT)$/i, (m) => (base.length > m.length + 1 ? '' : m));
    return {
      raw,
      clean: sym,
      yahooCandidates: [`${sym}-EUR`, `${sym}-USD`],
      ftCandidates: [],
      isIsin: false,
      isMorningstarId: false,
      suggestedCategory: 'crypto',
    };
  }

  return {
    raw,
    clean,
    yahooCandidates: [clean],
    ftCandidates: [],
    isIsin: false,
    isMorningstarId: false,
    suggestedCategory: category,
  };
}

export function normalizeCryptoBaseSymbol(input: string): string {
  const upper = input.trim().toUpperCase();
  const hyphen = upper.split('-')[0];
  if (hyphen.length >= 2 && hyphen.length <= 10) {
    return hyphen;
  }
  return upper;
}

export function inferDefaultWithholding(symbol: string, isin?: string, exchange?: string): number {
  const refIsin = isin?.toUpperCase() ?? '';
  const sym = symbol.toUpperCase();
  const ex = exchange?.toUpperCase() ?? '';

  if (refIsin.startsWith('IE') || refIsin.startsWith('LU') || refIsin.startsWith('GB') || sym.endsWith('.L')) {
    return 0;
  }
  if (refIsin.startsWith('ES') || sym.endsWith('.MC') || ex.includes('MAD')) {
    return 0; // Domestic Spain: handled by IRPF (19%) directly
  }
  if (refIsin.startsWith('DE') || sym.endsWith('.DE') || sym.endsWith('.F')) {
    return 26.375;
  }
  if (refIsin.startsWith('FR') || sym.endsWith('.PA')) {
    return 25;
  }
  if (refIsin.startsWith('CH') || sym.endsWith('.SW')) {
    return 35;
  }
  if (refIsin.startsWith('NL') || sym.endsWith('.AS')) {
    return 15;
  }
  if (refIsin.startsWith('US') || (!sym.includes('.') && !refIsin)) {
    return 15; // W-8BEN standard US treaty rate
  }
  return 15;
}
