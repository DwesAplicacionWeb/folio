import type { MarketStatus } from '../../types/portfolio.ts';

interface StatusBadgeProps {
  status: MarketStatus;
  compact?: boolean;
}

const STATUS_META: Record<MarketStatus, { label: string; dot: string; bg: string; text: string }> = {
  live: {
    label: 'En vivo',
    dot: 'bg-emerald-400',
    bg: 'bg-emerald-500/10 border-emerald-500/20',
    text: 'text-emerald-500 dark:text-emerald-400',
  },
  closed: {
    label: 'Cerrado',
    dot: 'bg-sky-400',
    bg: 'bg-sky-500/10 border-sky-500/20',
    text: 'text-sky-600 dark:text-sky-400',
  },
  cached: {
    label: 'Caché',
    dot: 'bg-slate-400',
    bg: 'bg-slate-500/10 border-slate-500/20',
    text: 'text-slate-500 dark:text-slate-400',
  },
  stale: {
    label: 'Desactualizado',
    dot: 'bg-amber-400',
    bg: 'bg-amber-500/10 border-amber-500/20',
    text: 'text-amber-600 dark:text-amber-400',
  },
  manual: {
    label: 'Manual',
    dot: 'bg-violet-400',
    bg: 'bg-violet-500/10 border-violet-500/20',
    text: 'text-violet-600 dark:text-violet-400',
  },
  error: {
    label: 'Sin feed',
    dot: 'bg-rose-400',
    bg: 'bg-rose-500/10 border-rose-500/20',
    text: 'text-rose-600 dark:text-rose-400',
  },
};

export function StatusBadge({ status, compact = false }: StatusBadgeProps) {
  const meta = STATUS_META[status] ?? STATUS_META.error;
  if (compact) {
    return (
      <span
        className={`inline-block h-2 w-2 rounded-full ${meta.dot} shrink-0`}
        title={meta.label}
      />
    );
  }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.bg} ${meta.text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot} ${status === 'live' ? 'animate-pulse' : ''}`} />
      {meta.label}
    </span>
  );
}
