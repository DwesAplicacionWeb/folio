import { lazy, Suspense, useEffect, useState } from 'react';
import type { ActiveTab } from './types/portfolio.ts';
import { useMarketPoller } from './lib/marketClient.ts';
import { useAndroidBackButton } from './lib/nativeBridge.ts';
import { usePortfolioSync } from './lib/sync/syncEngine.ts';
import {
  checkForGitHubUpdate,
  isVersionDismissed,
  type UpdateCheckResult,
} from './lib/updateChecker.ts';
import { usePortfolioStore } from './store/usePortfolioStore.ts';
import { AppShell } from './components/layout/AppShell.tsx';
import { PortfolioPage } from './pages/PortfolioPage.tsx';

const IncomePage = lazy(() =>
  import('./pages/IncomePage.tsx').then((m) => ({ default: m.IncomePage })),
);
const AddAssetPage = lazy(() =>
  import('./pages/AddAssetPage.tsx').then((m) => ({ default: m.AddAssetPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })),
);
const UpdateBannerModal = lazy(() =>
  import('./components/ui/UpdateBannerModal.tsx').then((m) => ({ default: m.UpdateBannerModal })),
);

function TabFallback() {
  return (
    <div className="space-y-3 animate-pulse">
      <div className="surface-card h-28 rounded-3xl" />
      <div className="surface-card h-48 rounded-2xl" />
      <div className="surface-card h-24 rounded-2xl" />
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('portfolio');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);

  useMarketPoller();
  usePortfolioSync();
  useAndroidBackButton(activeTab, setActiveTab);

  useEffect(() => {
    const checkDueInterest = () => {
      usePortfolioStore.getState().processPendingCashInterest();
    };
    checkDueInterest();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDueInterest();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Auto-check GitHub Releases on launch (cached 1h)
  useEffect(() => {
    let cancelled = false;
    void checkForGitHubUpdate(false).then((res) => {
      if (
        !cancelled &&
        res.status === 'update_available' &&
        res.latestVersion &&
        !isVersionDismissed(res.latestVersion)
      ) {
        setAvailableUpdate(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AppShell activeTab={activeTab} onTabChange={setActiveTab}>
      {activeTab === 'portfolio' && (
        <PortfolioPage onGoToAdd={() => setActiveTab('add')} />
      )}
      {activeTab !== 'portfolio' && (
        <Suspense fallback={<TabFallback />}>
          {activeTab === 'income' && <IncomePage />}
          {activeTab === 'add' && (
            <AddAssetPage onAdded={() => setActiveTab('portfolio')} />
          )}
          {activeTab === 'settings' && (
            <SettingsPage onUpdateFound={(res) => setAvailableUpdate(res)} />
          )}
        </Suspense>
      )}
      {availableUpdate && (
        <Suspense fallback={null}>
          <UpdateBannerModal
            update={availableUpdate}
            onClose={() => setAvailableUpdate(null)}
          />
        </Suspense>
      )}
    </AppShell>
  );
}
