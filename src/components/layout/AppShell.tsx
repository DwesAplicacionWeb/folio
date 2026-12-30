import { memo, useEffect, useState, type ReactNode } from 'react';
import {
  Briefcase,
  CalendarDays,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  PlusCircle,
  RefreshCw,
  Settings,
  Sun,
  Moon,
  Wifi,
} from 'lucide-react';
import type { ActiveTab } from '../../types/portfolio.ts';
import { usePortfolioStore } from '../../store/usePortfolioStore.ts';
import { refreshPortfolioMarketData } from '../../lib/marketClient.ts';
import { syncNativeStatusBar, triggerHaptic } from '../../lib/nativeBridge.ts';
import { formatRelativeTime } from '../../lib/format.ts';

interface AppShellProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: typeof Briefcase }> = [
  { id: 'portfolio', label: 'Cartera', icon: Briefcase },
  { id: 'income', label: 'Ingresos', icon: CalendarDays },
  { id: 'add', label: 'Añadir', icon: PlusCircle },
  { id: 'settings', label: 'Ajustes', icon: Settings },
];

/**
 * Isolated 1-second timer leaf so AppShell and page children never re-render every second.
 */
const RefreshStatusText = memo(function RefreshStatusText() {
  const lastSyncAt = usePortfolioStore((s) => s.lastSyncAt);
  const isRefreshing = usePortfolioStore((s) => s.isRefreshing);
  const refreshIntervalSec = usePortfolioStore((s) => s.settings.refreshIntervalSec);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  if (isRefreshing) {
    return (
      <p className="text-[11px] leading-tight text-[var(--text-secondary)] tabular-nums">
        Actualizando cotizaciones…
      </p>
    );
  }
  if (!lastSyncAt) {
    return (
      <p className="text-[11px] leading-tight text-[var(--text-secondary)] tabular-nums">
        Cargando mercado…
      </p>
    );
  }

  const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(lastSyncAt).getTime()) / 1000));
  const remainingSec = Math.max(0, (refreshIntervalSec || 60) - elapsedSec);

  return (
    <p className="text-[11px] leading-tight text-[var(--text-secondary)] tabular-nums">
      {formatRelativeTime(lastSyncAt, nowMs)} · {remainingSec}s
    </p>
  );
});

export function AppShell({ activeTab, onTabChange, children }: AppShellProps) {
  const theme = usePortfolioStore((s) => s.settings.theme);
  const hideAmounts = usePortfolioStore((s) => Boolean(s.settings.hideAmounts));
  const isRefreshing = usePortfolioStore((s) => s.isRefreshing);
  const syncStatus = usePortfolioStore((s) => s.syncStatus);
  const syncBackendName = usePortfolioStore((s) => s.syncBackendName);
  const updateSettings = usePortfolioStore((s) => s.updateSettings);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B0F17' : '#F8FAFC');
    }
    syncNativeStatusBar(theme);
  }, [theme]);

  const toggleTheme = () => {
    updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' });
  };

  const toggleHideAmounts = () => {
    updateSettings({ hideAmounts: !hideAmounts });
  };

  const handleManualRefresh = () => {
    void refreshPortfolioMarketData({ force: true, includeFunds: true });
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Sticky mobile-first header */}
      <header className="sticky top-0 z-30 safe-top border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="Folio"
              className="h-8 w-8 rounded-xl shadow-sm shrink-0"
            />
            <div>
              <h1 className="text-sm font-bold leading-tight tracking-tight">Folio</h1>
              <RefreshStatusText />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleHideAmounts}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 ${
                hideAmounts
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-500'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              aria-label={hideAmounts ? 'Mostrar cantidades' : 'Ocultar cantidades'}
              title={hideAmounts ? 'Mostrar cantidades' : 'Ocultar cantidades (solo %)'}
            >
              {hideAmounts ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onTabChange('settings')}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 ${
                syncStatus === 'synced'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                  : syncStatus === 'syncing' || syncStatus === 'connecting'
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-400'
                    : syncStatus === 'error'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-muted)]'
              }`}
              aria-label="Estado de sincronización"
              title={`Sincronización (${syncBackendName}): ${syncStatus}`}
            >
              {syncStatus === 'syncing' || syncStatus === 'connecting' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : syncStatus === 'offline' || syncStatus === 'disabled' ? (
                <CloudOff className="h-4 w-4" />
              ) : syncBackendName.toLowerCase().includes('firestore') ? (
                <Cloud className="h-4 w-4" />
              ) : (
                <Wifi className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)] disabled:opacity-60"
              aria-label="Actualizar precios"
              title="Actualizar precios y fondos"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin text-emerald-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition active:scale-95 hover:text-[var(--text-primary)]"
              aria-label="Cambiar tema"
              title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main scrollable content */}
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-24 pt-4">
        {children}
      </main>

      {/* Fixed bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 safe-bottom border-t border-[var(--border-subtle)] bg-[var(--bg-card)]/95 backdrop-blur-md">
        <div className="mx-auto grid max-w-2xl grid-cols-4">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onTabChange(id);
                }}
                className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition active:scale-95 ${
                  active
                    ? 'text-emerald-500 dark:text-emerald-400'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition ${
                    active ? 'bg-emerald-500/12' : ''
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.3 : 1.8} />
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
