import type {
  AssetCategory,
  CashPayoutFrequency,
  DividendOverride,
  FundSubtype,
  Holding,
  MetalCode,
  MetalType,
  MetalUnit,
  PayoutFrequency,
  RateType,
} from '../types/portfolio.ts';
import type { FirebaseWebConfig } from './sync/types.ts';
import { isValidPortfolioCode, normalizePortfolioCode } from './portfolioCode.ts';

export const MAX_QR_SNAPSHOT_BYTES = 2200;

export interface EncryptedEnvelope {
  version: 1;
  alg: 'AES-GCM-256';
  iv: string; // base64 (12 bytes)
  ciphertext: string; // base64
}

function cleanCode(portfolioCode: string): string {
  return portfolioCode.toUpperCase().replace(/[^A-Z2-9]/g, '');
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = globalThis.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256Bytes(text: string): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', enc);
  return new Uint8Array(digest);
}

/**
 * Derives a deterministic 64-character lowercase hex document ID from the
 * secret portfolio code so the raw code is never sent to any server.
 */
export async function deriveVaultDocId(portfolioCode: string): Promise<string> {
  const normalized = cleanCode(portfolioCode);
  const hash = await sha256Bytes(`patrimonio:vault:doc:v1:${normalized}`);
  return bytesToHex(hash);
}

/**
 * Derives an AES-GCM-256 CryptoKey from the secret portfolio code.
 * Uses a distinct domain-separated SHA-256 digest from deriveVaultDocId.
 */
export async function deriveAesKey(portfolioCode: string): Promise<CryptoKey> {
  const normalized = cleanCode(portfolioCode);
  const keyBytes = await sha256Bytes(`patrimonio:vault:enc:v1:${normalized}`);
  return globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptVaultPayload<T>(
  portfolioCode: string,
  data: T,
): Promise<EncryptedEnvelope> {
  const key = await deriveAesKey(portfolioCode);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    plaintext,
  );

  return {
    version: 1,
    alg: 'AES-GCM-256',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptVaultPayload<T>(
  portfolioCode: string,
  envelope: { iv: string; ciphertext: string },
): Promise<T> {
  const key = await deriveAesKey(portfolioCode);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  try {
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ciphertext.buffer as ArrayBuffer,
    );
    const json = new TextDecoder().decode(decrypted);
    return JSON.parse(json) as T;
  } catch {
    throw new Error('No se pudo descifrar la cartera (código incorrecto o datos alterados).');
  }
}

const CAT_TO_SHORT: Record<AssetCategory, string> = {
  stock_etf: 's',
  fund: 'f',
  crypto: 'cr',
  metal: 'm',
  cash: 'ca',
};

const SHORT_TO_CAT: Record<string, AssetCategory> = {
  s: 'stock_etf',
  f: 'fund',
  cr: 'crypto',
  m: 'metal',
  ca: 'cash',
};

const FREQ_TO_SHORT: Record<CashPayoutFrequency, string> = {
  monthly: 'm',
  quarterly: 'q',
  annual: 'a',
};

const SHORT_TO_FREQ: Record<string, CashPayoutFrequency> = {
  m: 'monthly',
  q: 'quarterly',
  a: 'annual',
};

interface CompactDividendOverride {
  a: number;
  f: PayoutFrequency;
  e?: string;
  p?: string;
}

interface CompactHolding {
  c: string;
  n: string;
  s: string;
  q: number;
  p?: number;
  u?: string;
  i?: string;
  ms?: string;
  ex?: string;
  mp?: number;
  um?: 1;
  lu?: string;
  wh?: number;
  do?: CompactDividendOverride;
  fs?: 'p';
  ci?: string;
  mt?: 'p' | 'e';
  mc?: MetalCode;
  mu?: 'g' | 'oz';
  pu?: number;
  bk?: string;
  rt?: RateType;
  ar?: number;
  rc?: number;
  pf?: string;
  pd?: number;
  cw?: number;
  ac?: 0;
  cn?: 0;
  li?: string;
}

interface CompactFirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

function encodeFirebaseConfig(cfg?: FirebaseWebConfig | null): CompactFirebaseConfig | undefined {
  if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.appId) return undefined;
  const out: CompactFirebaseConfig = {
    apiKey: cfg.apiKey,
    authDomain: cfg.authDomain || `${cfg.projectId}.firebaseapp.com`,
    projectId: cfg.projectId,
    appId: cfg.appId,
  };
  if (cfg.storageBucket) out.storageBucket = cfg.storageBucket;
  if (cfg.messagingSenderId) out.messagingSenderId = cfg.messagingSenderId;
  return out;
}

function decodeFirebaseConfig(raw: unknown): FirebaseWebConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const d = raw as Record<string, unknown>;
  const apiKey = typeof d.apiKey === 'string' ? d.apiKey.trim() : '';
  const projectId = typeof d.projectId === 'string' ? d.projectId.trim() : '';
  const appId = typeof d.appId === 'string' ? d.appId.trim() : '';
  if (!apiKey || !projectId || !appId) return undefined;
  const authDomain =
    typeof d.authDomain === 'string' && d.authDomain.trim()
      ? d.authDomain.trim()
      : `${projectId}.firebaseapp.com`;
  const cfg: FirebaseWebConfig = { apiKey, authDomain, projectId, appId };
  if (typeof d.storageBucket === 'string' && d.storageBucket.trim()) {
    cfg.storageBucket = d.storageBucket.trim();
  }
  if (typeof d.messagingSenderId === 'string' && d.messagingSenderId.trim()) {
    cfg.messagingSenderId = d.messagingSenderId.trim();
  }
  return cfg;
}

function encodeHolding(h: Holding): CompactHolding {
  const out: CompactHolding = {
    c: CAT_TO_SHORT[h.category],
    n: h.name,
    s: h.symbol,
    q: h.quantity,
  };
  if (!(h.category === 'cash' && h.avgBuyPrice === 1)) {
    out.p = h.avgBuyPrice;
  }
  if (h.currency && h.currency !== 'EUR') out.u = h.currency;
  if (h.isin) out.i = h.isin;
  if (h.morningstarId) out.ms = h.morningstarId;
  if (h.exchange) out.ex = h.exchange;
  if (h.manualPrice !== undefined) out.mp = h.manualPrice;
  if (h.useManualPrice) out.um = 1;
  if (h.logoUrl) out.lu = h.logoUrl;
  if (h.withholdingTaxPct !== undefined) out.wh = h.withholdingTaxPct;
  if (h.dividendOverride) {
    const dv: CompactDividendOverride = {
      a: h.dividendOverride.annualPerShare,
      f: h.dividendOverride.frequency,
    };
    if (h.dividendOverride.nextExDate) dv.e = h.dividendOverride.nextExDate;
    if (h.dividendOverride.nextPayDate) dv.p = h.dividendOverride.nextPayDate;
    out.do = dv;
  }
  if (h.fundSubtype === 'pension_plan') out.fs = 'p';
  if (h.coinId) out.ci = h.coinId;
  if (h.metalType) out.mt = h.metalType === 'physical' ? 'p' : 'e';
  if (h.metalCode) out.mc = h.metalCode;
  if (h.unit) out.mu = h.unit === 'troy_oz' ? 'oz' : 'g';
  if (h.purity !== undefined) out.pu = h.purity;
  if (h.bankName) out.bk = h.bankName;
  if (h.rateType) out.rt = h.rateType;
  if (h.annualRatePct !== undefined) out.ar = h.annualRatePct;
  if (h.remuneratedCap !== undefined) out.rc = h.remuneratedCap;
  if (h.payoutFrequency) out.pf = FREQ_TO_SHORT[h.payoutFrequency];
  if (h.payoutDay !== undefined) out.pd = h.payoutDay;
  if (h.cashWithholdingPct !== undefined) out.cw = h.cashWithholdingPct;
  if (h.autoCreditInterest === false) out.ac = 0;
  if (h.creditInterestNet === false) out.cn = 0;
  if (h.lastInterestCreditedDate) out.li = h.lastInterestCreditedDate;
  return out;
}

const VALID_PAYOUT_FREQS = new Set<PayoutFrequency>([
  'monthly',
  'quarterly',
  'semiannual',
  'annual',
  'irregular',
]);

function decodeHolding(raw: unknown, idx: number, suffix: string, nowIso: string): Holding | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const category = typeof r.c === 'string' ? SHORT_TO_CAT[r.c] : undefined;
  if (!category) return null;
  const name = typeof r.n === 'string' ? r.n : '';
  const symbol = typeof r.s === 'string' ? r.s : '';
  const quantity = typeof r.q === 'number' && Number.isFinite(r.q) ? r.q : NaN;
  if (!name || !symbol || !Number.isFinite(quantity)) return null;

  const avgBuyPrice =
    typeof r.p === 'number' && Number.isFinite(r.p) ? r.p : category === 'cash' ? 1 : 0;
  const currency = typeof r.u === 'string' && r.u ? r.u : 'EUR';

  const holding: Holding = {
    id: `pos-qr-${idx}-${suffix}`,
    category,
    name,
    symbol,
    currency,
    quantity,
    avgBuyPrice,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (typeof r.i === 'string') holding.isin = r.i;
  if (typeof r.ms === 'string') holding.morningstarId = r.ms;
  if (typeof r.ex === 'string') holding.exchange = r.ex;
  if (typeof r.mp === 'number' && Number.isFinite(r.mp)) holding.manualPrice = r.mp;
  if (r.um === 1) holding.useManualPrice = true;
  if (typeof r.lu === 'string' && r.lu.trim()) holding.logoUrl = r.lu.trim();
  if (typeof r.wh === 'number' && Number.isFinite(r.wh)) holding.withholdingTaxPct = r.wh;
  if (r.do && typeof r.do === 'object') {
    const dv = r.do as Record<string, unknown>;
    if (
      typeof dv.a === 'number' &&
      Number.isFinite(dv.a) &&
      typeof dv.f === 'string' &&
      VALID_PAYOUT_FREQS.has(dv.f as PayoutFrequency)
    ) {
      const override: DividendOverride = {
        annualPerShare: dv.a,
        frequency: dv.f as PayoutFrequency,
      };
      if (typeof dv.e === 'string') override.nextExDate = dv.e;
      if (typeof dv.p === 'string') override.nextPayDate = dv.p;
      holding.dividendOverride = override;
    }
  }
  if (category === 'fund') {
    holding.fundSubtype = (r.fs === 'p' ? 'pension_plan' : 'investment_fund') as FundSubtype;
  }
  if (typeof r.ci === 'string') holding.coinId = r.ci;
  if (r.mt === 'p' || r.mt === 'e') {
    holding.metalType = (r.mt === 'p' ? 'physical' : 'etc') as MetalType;
  }
  if (r.mc === 'XAU' || r.mc === 'XAG' || r.mc === 'XPT' || r.mc === 'XPD') {
    holding.metalCode = r.mc;
  }
  if (r.mu === 'g' || r.mu === 'oz') {
    holding.unit = (r.mu === 'oz' ? 'troy_oz' : 'grams') as MetalUnit;
  }
  if (typeof r.pu === 'number' && Number.isFinite(r.pu)) holding.purity = r.pu;
  if (typeof r.bk === 'string') holding.bankName = r.bk;
  if (r.rt === 'TAE' || r.rt === 'TIN') holding.rateType = r.rt;
  if (typeof r.ar === 'number' && Number.isFinite(r.ar)) holding.annualRatePct = r.ar;
  if (typeof r.rc === 'number' && Number.isFinite(r.rc)) holding.remuneratedCap = r.rc;
  if (typeof r.pf === 'string' && SHORT_TO_FREQ[r.pf]) {
    holding.payoutFrequency = SHORT_TO_FREQ[r.pf];
  }
  if (typeof r.pd === 'number' && Number.isFinite(r.pd)) holding.payoutDay = r.pd;
  if (typeof r.cw === 'number' && Number.isFinite(r.cw)) holding.cashWithholdingPct = r.cw;
  if (category === 'cash') {
    holding.autoCreditInterest = r.ac === 0 ? false : true;
    holding.creditInterestNet = r.cn === 0 ? false : true;
  } else {
    if (r.ac === 0) holding.autoCreditInterest = false;
    if (r.cn === 0) holding.creditInterestNet = false;
  }
  if (typeof r.li === 'string') holding.lastInterestCreditedDate = r.li;

  return holding;
}

export function buildDirectTransferQrPayload(args: {
  portfolioCode: string;
  holdings: Holding[];
  irpfPct: number;
  defaultWithholdingPct: number;
  firebaseConfig?: FirebaseWebConfig | null;
}): { payload: string | null; tooLarge: boolean; bytes: number } {
  const fb = encodeFirebaseConfig(args.firebaseConfig);
  const body = {
    app: 'folio',
    v: 2,
    t: 'snap',
    code: args.portfolioCode,
    irpf: args.irpfPct,
    wh: args.defaultWithholdingPct,
    ...(fb ? { fb } : {}),
    h: args.holdings.map(encodeHolding),
  };
  const json = JSON.stringify(body);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_QR_SNAPSHOT_BYTES) {
    return { payload: null, tooLarge: true, bytes };
  }
  return { payload: json, tooLarge: false, bytes };
}

export function buildSyncQrPayload(
  portfolioCode: string,
  firebaseConfig?: FirebaseWebConfig | null,
): string {
  const fb = encodeFirebaseConfig(firebaseConfig);
  if (fb) {
    return JSON.stringify({
      app: 'folio',
      v: 2,
      code: portfolioCode,
      fb,
    });
  }
  return JSON.stringify({
    app: 'folio',
    v: 1,
    code: portfolioCode,
  });
}

export type ParsedQrPayload =
  | {
      kind: 'snapshot';
      code: string;
      holdings: Holding[];
      irpfPct?: number;
      defaultWithholdingPct?: number;
      firebaseConfig?: FirebaseWebConfig;
    }
  | {
      kind: 'sync_code';
      code: string;
      firebaseConfig?: FirebaseWebConfig;
    };

/**
 * Parses a scanned QR string (snapshot v2 or sync code v1/v2), deep-link URL
 * (?link= or #link=), or raw code. Returns null if invalid.
 */
export function parseQrPayload(rawInput: string): ParsedQrPayload | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  // 1) JSON QR payload: {"app":"folio"|"patrimonio","v":1|2,...}
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const app = parsed.app;
      if (app !== undefined && app !== 'folio' && app !== 'patrimonio') {
        return null;
      }
      if (typeof parsed.code !== 'string') return null;
      const code = normalizePortfolioCode(parsed.code);
      if (!isValidPortfolioCode(code)) return null;

      const firebaseConfig = decodeFirebaseConfig(parsed.fb);

      if (parsed.t === 'snap' && Array.isArray(parsed.h)) {
        const nowIso = new Date().toISOString();
        const suffix = Math.random().toString(36).slice(2, 6);
        const holdings: Holding[] = [];
        for (let i = 0; i < parsed.h.length; i += 1) {
          const decoded = decodeHolding(parsed.h[i], i, suffix, nowIso);
          if (decoded) holdings.push(decoded);
        }
        return {
          kind: 'snapshot',
          code,
          holdings,
          irpfPct: typeof parsed.irpf === 'number' && Number.isFinite(parsed.irpf) ? parsed.irpf : undefined,
          defaultWithholdingPct:
            typeof parsed.wh === 'number' && Number.isFinite(parsed.wh) ? parsed.wh : undefined,
          ...(firebaseConfig ? { firebaseConfig } : {}),
        };
      }

      return {
        kind: 'sync_code',
        code,
        ...(firebaseConfig ? { firebaseConfig } : {}),
      };
    } catch {
      return null;
    }
  }

  // 2) URL with ?link=<CODE> or #link=<CODE>
  if (/^https?:\/\//i.test(raw) || raw.includes('link=')) {
    try {
      const url = /^https?:\/\//i.test(raw)
        ? new URL(raw)
        : new URL(raw.startsWith('?') || raw.startsWith('#') ? `https://local/${raw}` : `https://local/?${raw}`);
      const fromSearch = url.searchParams.get('link');
      if (fromSearch) {
        const normalized = normalizePortfolioCode(fromSearch);
        if (isValidPortfolioCode(normalized)) return { kind: 'sync_code', code: normalized };
      }
      if (url.hash) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const fromHash = hashParams.get('link');
        if (fromHash) {
          const normalized = normalizePortfolioCode(fromHash);
          if (isValidPortfolioCode(normalized)) return { kind: 'sync_code', code: normalized };
        }
      }
    } catch {
      // Fall through to plain code check
    }
  }

  // 3) Plain code string
  const normalized = normalizePortfolioCode(raw);
  return isValidPortfolioCode(normalized) ? { kind: 'sync_code', code: normalized } : null;
}

/**
 * Parses a scanned QR string, deep-link URL (?link= or #link=), or raw code
 * into a normalized valid portfolio code. Returns null if invalid.
 */
export function parseQrOrLinkCode(rawInput: string): string | null {
  return parseQrPayload(rawInput)?.code ?? null;
}
