import { memo, useEffect, useMemo, useState } from 'react';
import { Landmark } from 'lucide-react';
import type { FundSubtype, Holding, MetalCode } from '../../types/portfolio.ts';
import {
  EXCHANGE_SUFFIX_MAP,
  KNOWN_ETF_ALIASES,
  normalizeCryptoBaseSymbol,
} from '../../lib/symbolNormalizer.ts';

interface AssetAvatarProps {
  holding: Pick<
    Holding,
    'category' | 'name' | 'symbol' | 'isin' | 'metalType' | 'metalCode' | 'fundSubtype' | 'logoUrl'
  >;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-10 w-10 rounded-xl',
  lg: 'h-12 w-12 rounded-2xl',
} as const;

const PENSION_PATTERN = /\bpp\b|pensi[oó]n|jubilaci[oó]n|0P0001LIG7/i;
const VALID_ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

// Module-level cache of resolved logo URLs (or null if all candidates failed)
const resolvedLogoCache = new Map<string, string | null>();

export function resolveFundSubtype(
  holding: Pick<Holding, 'name' | 'symbol' | 'fundSubtype'>,
): FundSubtype {
  if (holding.fundSubtype === 'pension_plan' || holding.fundSubtype === 'investment_fund') {
    return holding.fundSubtype;
  }
  if (PENSION_PATTERN.test(holding.name) || PENSION_PATTERN.test(holding.symbol)) {
    return 'pension_plan';
  }
  return 'investment_fund';
}

export function detectPhysicalMetalCode(
  holding: Pick<Holding, 'metalCode' | 'symbol' | 'name'>,
): MetalCode {
  if (holding.metalCode) return holding.metalCode;
  const upperSym = holding.symbol.toUpperCase();
  if (upperSym === 'XAU' || upperSym === 'XAG' || upperSym === 'XPT' || upperSym === 'XPD') {
    return upperSym;
  }
  const lower = holding.name.toLowerCase();
  if (lower.includes('plata') || lower.includes('silver')) return 'XAG';
  if (lower.includes('platino') || lower.includes('platinum')) return 'XPT';
  if (lower.includes('paladio') || lower.includes('palladium')) return 'XPD';
  return 'XAU';
}

const LEGAL_TOKENS = new Set([
  'socimi',
  'sa',
  's',
  'a',
  'b',
  'as',
  'ab',
  'nv',
  'se',
  'ag',
  'plc',
  'inc',
  'corp',
  'corporation',
  'corporacion',
  'ltd',
  'limited',
  'group',
  'holding',
  'holdings',
  'class',
  'adr',
  'ucits',
  'etf',
  'common',
  'shares',
  'co',
  'company',
  'spa',
  'oyj',
  'asa',
  'kk',
  'gmbh',
  'kgaa',
]);

export function resolveCustomLogoUrl(input?: string): string | null {
  const trimmed = input?.trim() ?? '';
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const domain = trimmed
    .toLowerCase()
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .trim();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
  }
  return null;
}

export function buildTradingViewSlugs(name?: string): string[] {
  if (!name) return [];
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[&/.,()'"`]+/g, ' ')
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .trim();
  if (!normalized) return [];

  const tokens = normalized.split(/\s+/).filter(Boolean);
  let start = 0;
  let end = tokens.length;
  while (start < end && LEGAL_TOKENS.has(tokens[start])) start += 1;
  while (end > start && LEGAL_TOKENS.has(tokens[end - 1])) end -= 1;
  const core = tokens.slice(start, end);
  if (core.length === 0) return [];

  const out: string[] = [];
  const fullSlug = core.join('-');
  if (fullSlug.length >= 2) out.push(fullSlug);
  if (core.length > 1 && core[0].length >= 3) {
    out.push(core[0]);
  }
  return Array.from(new Set(out));
}

function normalizeLogoFullSymbol(rawSymbol: string): string {
  const upper = rawSymbol.trim().toUpperCase();
  if (!upper) return '';
  const alias = KNOWN_ETF_ALIASES[upper];
  if (alias?.yahoo) return alias.yahoo.toUpperCase();
  for (const [suffix, target] of Object.entries(EXCHANGE_SUFFIX_MAP)) {
    if (upper.endsWith(suffix)) {
      return upper.slice(0, -suffix.length) + target;
    }
  }
  return upper;
}

export function buildLogoCandidates(
  holding: Pick<Holding, 'category' | 'symbol' | 'isin' | 'metalType'> & {
    name?: string;
    logoUrl?: string;
  },
): string[] {
  const candidates: string[] = [];

  const customUrl = resolveCustomLogoUrl(holding.logoUrl);
  if (customUrl) {
    candidates.push(customUrl);
  }

  if (holding.category === 'crypto') {
    const base = normalizeCryptoBaseSymbol(holding.symbol);
    candidates.push(`https://assets.coincap.io/assets/icons/${base.toLowerCase()}@2x.png`);
    candidates.push(`https://api.elbstream.com/logos/symbol/${encodeURIComponent(base)}?format=png&size=128`);
    return Array.from(new Set(candidates));
  }

  if (holding.category === 'stock_etf' || (holding.category === 'metal' && holding.metalType === 'etc')) {
    const rawFull = holding.symbol.trim().toUpperCase();
    const normalizedFull = normalizeLogoFullSymbol(rawFull);
    const fullPattern = /^[A-Z0-9-]+(\.[A-Z0-9]+)?$/;
    const isin = holding.isin?.trim().toUpperCase() ?? '';
    const baseTicker = normalizedFull.split('.')[0];

    // 1) Valid 12-char ISIN lookup on curated logo APIs (Elbstream -> Parqet)
    if (VALID_ISIN_RE.test(isin)) {
      candidates.push(`https://api.elbstream.com/logos/isin/${encodeURIComponent(isin)}?format=png&size=128`);
      candidates.push(`https://assets.parqet.com/logos/isin/${encodeURIComponent(isin)}?format=png`);
    }

    // 2) Normalized full symbol WITH exchange suffix (VIS.MC, RED.MC, MRL.MC, NOVO-B.CO, SKF-B.ST, URNU.DE)
    if (normalizedFull && fullPattern.test(normalizedFull)) {
      candidates.push(`https://api.elbstream.com/logos/symbol/${encodeURIComponent(normalizedFull)}?format=png&size=128`);
      candidates.push(`https://assets.parqet.com/logos/symbol/${encodeURIComponent(normalizedFull)}?format=png`);
    }

    // 3) Raw full symbol (if different from normalized, e.g. URNU.XETRA)
    if (rawFull && rawFull !== normalizedFull && fullPattern.test(rawFull)) {
      candidates.push(`https://api.elbstream.com/logos/symbol/${encodeURIComponent(rawFull)}?format=png&size=128`);
    }

    // 4) TradingView vector SVG CDN from normalized company name
    for (const slug of buildTradingViewSlugs(holding.name)) {
      candidates.push(`https://s3-symbol-logo.tradingview.com/${encodeURIComponent(slug)}--big.svg`);
    }

    // 5) Base ticker without exchange suffix on curated logo APIs (US stocks / fallback)
    if (baseTicker && baseTicker !== normalizedFull && /^[A-Z0-9-]+$/.test(baseTicker)) {
      candidates.push(`https://api.elbstream.com/logos/symbol/${encodeURIComponent(baseTicker)}?format=png&size=128`);
      candidates.push(`https://assets.parqet.com/logos/symbol/${encodeURIComponent(baseTicker)}?format=png`);
    }

    // 6) FMP strictly last resort (can occasionally return product photos like VIS.MC)
    if (normalizedFull && fullPattern.test(normalizedFull)) {
      candidates.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(normalizedFull)}.png`);
    }
    if (baseTicker && baseTicker !== normalizedFull && /^[A-Z0-9-]+$/.test(baseTicker)) {
      candidates.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(baseTicker)}.png`);
    }
  }

  return Array.from(new Set(candidates));
}

function GoldBullionIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="goldTop" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="55%" stopColor="#FACC15" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id="goldFront" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
        <linearGradient id="goldSide" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#B45309" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>
      </defs>
      {/* Top trapezoidal face */}
      <polygon points="10,14 29,14 33,24 6,24" fill="url(#goldTop)" />
      {/* Top shine highlight */}
      <polygon points="12,15.5 22,15.5 19,21.5 9,21.5" fill="#FEF9C3" opacity="0.55" />
      {/* Front bevel */}
      <polygon points="6,24 33,24 34,29 5,29" fill="url(#goldFront)" />
      {/* Right slight shadow bevel */}
      <polygon points="29,14 33,24 34,29 30,24" fill="url(#goldSide)" opacity="0.45" />
      {/* Crisp bevel edge */}
      <line x1="6" y1="24" x2="33" y2="24" stroke="#FEF08A" strokeWidth="1" opacity="0.85" />
      {/* Small engraved mark */}
      <text x="19.5" y="21.5" textAnchor="middle" fontSize="5" fontWeight="800" fill="#78350F" opacity="0.65">
        999.9
      </text>
    </svg>
  );
}

function SilverBullionIcon({ tint = 'silver' }: { tint?: 'silver' | 'platinum' | 'palladium' }) {
  const palette =
    tint === 'platinum'
      ? { topA: '#F8FAFC', topB: '#CBD5E1', topC: '#64748B', frontA: '#94A3B8', frontB: '#334155', text: '#334155' }
      : tint === 'palladium'
        ? { topA: '#F1F5F9', topB: '#BAE6FD', topC: '#64748B', frontA: '#7DD3FC', frontB: '#334155', text: '#1E3A5F' }
        : { topA: '#FFFFFF', topB: '#E2E8F0', topC: '#94A3B8', frontA: '#CBD5E1', frontB: '#475569', text: '#334155' };

  const idSuffix = tint;
  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id={`top-${idSuffix}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={palette.topA} />
          <stop offset="55%" stopColor={palette.topB} />
          <stop offset="100%" stopColor={palette.topC} />
        </linearGradient>
        <linearGradient id={`front-${idSuffix}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={palette.frontA} />
          <stop offset="100%" stopColor={palette.frontB} />
        </linearGradient>
      </defs>
      <polygon points="10,14 29,14 33,24 6,24" fill={`url(#top-${idSuffix})`} />
      <polygon points="12,15.5 22,15.5 19,21.5 9,21.5" fill="#FFFFFF" opacity="0.65" />
      <polygon points="6,24 33,24 34,29 5,29" fill={`url(#front-${idSuffix})`} />
      <line x1="6" y1="24" x2="33" y2="24" stroke="#FFFFFF" strokeWidth="1" opacity="0.9" />
      <text x="19.5" y="21.5" textAnchor="middle" fontSize="5" fontWeight="800" fill={palette.text} opacity="0.7">
        {tint === 'platinum' ? 'PT' : tint === 'palladium' ? 'PD' : '999'}
      </text>
    </svg>
  );
}

function BitcoinLogoIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      <circle cx="20" cy="20" r="19" fill="#F7931A" />
      <g transform="rotate(14 20 20)">
        <text
          x="20"
          y="27"
          textAnchor="middle"
          fontFamily="Arial, Helvetica, sans-serif"
          fontSize="22"
          fontWeight="800"
          fill="#FFFFFF"
        >
          ₿
        </text>
      </g>
    </svg>
  );
}

function InvestmentFundIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      {/* Globe outline */}
      <circle cx="19" cy="20" r="11" fill="none" stroke="#6366F1" strokeWidth="2" opacity="0.85" />
      <ellipse cx="19" cy="20" rx="5" ry="11" fill="none" stroke="#6366F1" strokeWidth="1.4" opacity="0.65" />
      <line x1="8.5" y1="16.5" x2="29.5" y2="16.5" stroke="#6366F1" strokeWidth="1.3" opacity="0.5" />
      <line x1="8.5" y1="23.5" x2="29.5" y2="23.5" stroke="#6366F1" strokeWidth="1.3" opacity="0.5" />
      {/* Upward growth arrow overlay */}
      <path
        d="M11 26 L18 19.5 L22.5 23 L30.5 13"
        fill="none"
        stroke="#4F46E5"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25.5 13 H30.5 V18"
        fill="none"
        stroke="#4F46E5"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PensionPlanIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
      {/* Protective shield */}
      <path
        d="M20 6.5 L31 11 V19.5 C31 26.8 26.2 31.8 20 34 C13.8 31.8 9 26.8 9 19.5 V11 Z"
        fill="#14B8A6"
        fillOpacity="0.22"
        stroke="#2DD4BF"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Time / retirement clock inside shield */}
      <circle cx="20" cy="19.5" r="6" fill="none" stroke="#FBBF24" strokeWidth="2" />
      <path
        d="M20 16 V19.5 L22.6 21.2"
        fill="none"
        stroke="#FDE68A"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const AssetAvatar = memo(function AssetAvatar({ holding, size = 'md' }: AssetAvatarProps) {
  const sizeCls = SIZE_CLASSES[size];
  const isCash = holding.category === 'cash';
  const isPhysicalMetal = holding.category === 'metal' && (holding.metalType ?? 'physical') === 'physical';
  const isBitcoin = holding.category === 'crypto' && normalizeCryptoBaseSymbol(holding.symbol) === 'BTC';
  const isFund = holding.category === 'fund';

  const candidates = useMemo(() => {
    if (isCash || isPhysicalMetal || isBitcoin || isFund) return [];
    return buildLogoCandidates(holding);
  }, [
    isCash,
    isPhysicalMetal,
    isBitcoin,
    isFund,
    holding.category,
    holding.symbol,
    holding.isin,
    holding.metalType,
    holding.name,
    holding.logoUrl,
  ]);

  const cacheKey = `${holding.category}:${holding.isin ?? ''}:${holding.symbol.toUpperCase()}:${holding.name}:${holding.logoUrl ?? ''}`;

  const [attemptIdx, setAttemptIdx] = useState(0);
  const [cachedUrl, setCachedUrl] = useState<string | null | undefined>(() =>
    candidates.length > 0 ? resolvedLogoCache.get(cacheKey) : null,
  );

  useEffect(() => {
    setAttemptIdx(0);
    setCachedUrl(candidates.length > 0 ? resolvedLogoCache.get(cacheKey) : null);
  }, [cacheKey, candidates.length]);

  // 1) Cash
  if (isCash) {
    return (
      <div className={`${sizeCls} flex shrink-0 items-center justify-center bg-emerald-500/15 text-emerald-400`}>
        <Landmark className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
      </div>
    );
  }

  // 2) Physical Metals (custom Gold/Silver/Platinum/Palladium bullion bars)
  if (isPhysicalMetal) {
    const code = detectPhysicalMetalCode(holding);
    if (code === 'XAU') {
      return (
        <div className={`${sizeCls} flex shrink-0 items-center justify-center bg-amber-500/15 p-1`}>
          <GoldBullionIcon />
        </div>
      );
    }
    const tint = code === 'XPT' ? 'platinum' : code === 'XPD' ? 'palladium' : 'silver';
    return (
      <div className={`${sizeCls} flex shrink-0 items-center justify-center bg-slate-400/15 p-1`}>
        <SilverBullionIcon tint={tint} />
      </div>
    );
  }

  // 3) Bitcoin (authentic orange ₿ logo)
  if (isBitcoin) {
    return (
      <div className={`${sizeCls} flex shrink-0 items-center justify-center p-0.5`}>
        <BitcoinLogoIcon />
      </div>
    );
  }

  // 4) Funds & Pension Plans (distinct bespoke icons)
  if (isFund) {
    const subtype = resolveFundSubtype(holding);
    if (subtype === 'pension_plan') {
      return (
        <div className={`${sizeCls} flex shrink-0 items-center justify-center bg-teal-500/15 p-1`} title="Plan de pensiones">
          <PensionPlanIcon />
        </div>
      );
    }
    return (
      <div className={`${sizeCls} flex shrink-0 items-center justify-center bg-indigo-500/15 p-1`} title="Fondo de inversión">
        <InvestmentFundIcon />
      </div>
    );
  }

  // 5) Remote company / ETF / crypto logos
  const activeUrl =
    cachedUrl !== undefined
      ? cachedUrl
      : attemptIdx < candidates.length
        ? candidates[attemptIdx]
        : null;

  if (activeUrl) {
    const isCrypto = holding.category === 'crypto';
    return (
      <div
        className={`${sizeCls} flex shrink-0 items-center justify-center overflow-hidden ${
          isCrypto ? 'bg-amber-500/12 p-1' : 'bg-white/95 p-1 shadow-xs border border-black/5'
        }`}
      >
        <img
          src={activeUrl}
          alt={holding.symbol}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain rounded-sm"
          onLoad={() => {
            resolvedLogoCache.set(cacheKey, activeUrl);
          }}
          onError={() => {
            if (cachedUrl !== undefined) {
              resolvedLogoCache.delete(cacheKey);
              setCachedUrl(undefined);
            }
            const next = attemptIdx + 1;
            if (next >= candidates.length) {
              resolvedLogoCache.set(cacheKey, null);
            }
            setAttemptIdx(next);
          }}
        />
      </div>
    );
  }

  // 6) Clean monogram fallback
  const baseLabel = holding.symbol.trim().toUpperCase().split('.')[0].slice(0, 4);
  const bgCls =
    holding.category === 'crypto'
      ? 'bg-amber-500/15 text-amber-400'
      : holding.category === 'metal'
        ? 'bg-yellow-500/15 text-yellow-400'
        : 'bg-sky-500/15 text-sky-400';

  return (
    <div className={`${sizeCls} flex shrink-0 items-center justify-center ${bgCls} font-extrabold text-[10px] tracking-tight`}>
      {baseLabel || '?'}
    </div>
  );
});
