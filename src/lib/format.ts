const eurFormatter = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always' as unknown as boolean,
});

const eurCompactFormatter = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

const numberFormatter = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4,
});

const pctFormatter = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const shortDateFormatter = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
});

const fullDateFormatter = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const timeFormatter = new Intl.DateTimeFormat('es-ES', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function formatEur(value: number, signed = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  const formatted = eurFormatter.format(safe);
  if (signed && safe > 0) return `+${formatted}`;
  return formatted;
}

export function formatEurCompact(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return eurCompactFormatter.format(safe);
}

export function formatCurrency(value: number, currency = 'EUR'): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: safe < 1 ? 4 : 2,
      maximumFractionDigits: safe < 1 ? 6 : 2,
    }).format(safe);
  } catch {
    return `${formatNumber(safe, 2)} ${currency}`;
  }
}

export function formatPct(value: number, signed = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  const str = `${pctFormatter.format(safe)} %`;
  if (signed && safe > 0) return `+${str}`;
  return str;
}

export function formatNumber(value: number, maxDecimals = 4): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (maxDecimals === 4) return numberFormatter.format(safe);
  return new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(safe);
}

export function formatQuantity(value: number, maxDecimals = 6): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(safe);
}

export function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? shortDateFormatter.format(d) : iso;
}

export function formatFullDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d ? fullDateFormatter.format(d) : iso;
}

export function formatTime(isoOrDate?: string | Date): string {
  if (!isoOrDate) return '—';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '—';
  return timeFormatter.format(d);
}

export function parseIsoDate(iso: string): Date | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatRelativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return 'Sin datos';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Sin datos';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'Ahora mismo';
  if (diffSec < 60) return `Hace ${diffSec} s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  return `Hace ${diffDays} d`;
}

export const CATEGORY_LABELS: Record<string, string> = {
  stock_etf: 'Acciones y ETFs',
  fund: 'Fondos',
  crypto: 'Cripto',
  metal: 'Metales',
  cash: 'Efectivo',
};

export const CATEGORY_SHORT_LABELS: Record<string, string> = {
  stock_etf: 'Acc./ETFs',
  fund: 'Fondos',
  crypto: 'Cripto',
  metal: 'Metales',
  cash: 'Efectivo',
};

export const CATEGORY_COLORS: Record<string, string> = {
  stock_etf: '#38BDF8',
  fund: '#818CF8',
  crypto: '#F59E0B',
  metal: '#EAB308',
  cash: '#10B981',
};

export const MONTH_LABELS_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];
