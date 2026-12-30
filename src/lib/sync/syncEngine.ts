import { useEffect } from 'react';
import { usePortfolioStore } from '../../store/usePortfolioStore.ts';
import { getApiBaseUrl, isNativeCapacitor } from '../apiBase.ts';
import { refreshPortfolioMarketData } from '../marketClient.ts';
import { decryptVaultPayload, deriveVaultDocId, encryptVaultPayload, parseQrPayload } from '../vaultCrypto.ts';
import { getActiveFirebaseConfig, saveFirebaseConfig } from './firebaseConfig.ts';
import { LanSseSyncAdapter } from './lanAdapter.ts';
import type { EncryptedVaultDocument, SyncAdapter, SyncedPortfolioData } from './types.ts';

const DEVICE_ID_KEY = 'patrimonio_device_id_v1';

function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const generated =
      typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
        ? `dev-${globalThis.crypto.randomUUID().slice(0, 12)}`
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev-${Date.now().toString(36)}`;
  }
}

function buildLocalSyncData(): SyncedPortfolioData {
  const s = usePortfolioStore.getState();
  return {
    holdings: s.holdings,
    transactions: s.transactions,
    snapshots: s.snapshots,
    syncedSettings: {
      baseCurrency: s.settings.baseCurrency,
      irpfPct: s.settings.irpfPct,
      defaultWithholdingPct: s.settings.defaultWithholdingPct,
      incomeDisplayMode: s.settings.incomeDisplayMode,
    },
  };
}

async function resolveAdapter(): Promise<SyncAdapter | null> {
  const { syncMode } = usePortfolioStore.getState().settings;
  if (syncMode === 'off') return null;

  const { config } = getActiveFirebaseConfig();
  if (syncMode === 'firestore') {
    if (!config) return null;
    const { FirestoreSyncAdapter } = await import('./firestoreAdapter.ts');
    return new FirestoreSyncAdapter(config);
  }
  if (syncMode === 'lan') {
    if (isNativeCapacitor() && !getApiBaseUrl()) return null;
    return new LanSseSyncAdapter();
  }
  // auto: dynamically import Firebase SDK only when configured (~688 KB saved!)
  if (config) {
    const { FirestoreSyncAdapter } = await import('./firestoreAdapter.ts');
    return new FirestoreSyncAdapter(config);
  }
  if (isNativeCapacitor() && !getApiBaseUrl()) return null;
  return new LanSseSyncAdapter();
}

let activeAdapter: SyncAdapter | null = null;
let activeDocId: string | null = null;
let activeUnsub: (() => void) | null = null;
let pushTimer: number | null = null;
let isPushing = false;
let isLinking = false;
let lastKnownDeviceId = '';
let configVersion = 0;

function cleanupSubscription(): void {
  if (activeUnsub) {
    activeUnsub();
    activeUnsub = null;
  }
  if (pushTimer !== null) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
}

async function applyRemoteDoc(remoteDoc: EncryptedVaultDocument, portfolioCode: string): Promise<boolean> {
  const store = usePortfolioStore.getState();
  const deviceId = lastKnownDeviceId || getDeviceId();

  // Ignore echo of our own just-written revision
  if (remoteDoc.deviceId === deviceId && remoteDoc.revision <= store.syncRevision) {
    return false;
  }

  // Only apply if newer (or local has no synced revision yet / is untouched demo data)
  if (
    remoteDoc.revision < store.syncRevision ||
    (remoteDoc.revision === store.syncRevision && !store.settings.isDemoData && store.syncRevision > 0)
  ) {
    return false;
  }

  const decrypted = await decryptVaultPayload<SyncedPortfolioData>(portfolioCode, remoteDoc);
  store.applyRemoteSyncData(decrypted, remoteDoc.revision, remoteDoc.updatedAt);
  store.processPendingCashInterest();
  void refreshPortfolioMarketData({ includeFunds: true });
  return true;
}

async function pushLocalState(adapter: SyncAdapter, docId: string, portfolioCode: string, explicitRevision?: number): Promise<void> {
  if (isPushing) return;
  isPushing = true;
  const store = usePortfolioStore.getState();
  const deviceId = lastKnownDeviceId || getDeviceId();
  lastKnownDeviceId = deviceId;

  store.setSyncMeta({ syncStatus: 'syncing', syncError: null });

  try {
    const nextRevision = explicitRevision ?? Math.max(1, store.syncRevision + 1);
    const payload = buildLocalSyncData();
    const envelope = await encryptVaultPayload(portfolioCode, payload);
    const nowIso = new Date().toISOString();

    const doc: EncryptedVaultDocument = {
      ...envelope,
      revision: nextRevision,
      updatedAt: nowIso,
      deviceId,
    };

    const res = await adapter.push(docId, doc);
    if (res.conflict && res.remoteDocument) {
      await applyRemoteDoc(res.remoteDocument, portfolioCode);
      return;
    }

    usePortfolioStore.getState().setSyncMeta({
      syncRevision: nextRevision,
      lastCloudSyncAt: nowIso,
      syncStatus: 'synced',
      syncError: null,
    });
  } catch (err) {
    usePortfolioStore.getState().setSyncMeta({
      syncStatus: navigator.onLine ? 'error' : 'offline',
      syncError: err instanceof Error ? err.message : 'Error de sincronización',
    });
  } finally {
    isPushing = false;
  }
}

export async function forceSyncNow(): Promise<{ ok: boolean; message: string }> {
  const store = usePortfolioStore.getState();
  const adapter = await resolveAdapter();
  if (!adapter) {
    const isNativeWithoutServer = isNativeCapacitor() && !getApiBaseUrl() && store.settings.syncMode !== 'off';
    const msg =
      store.settings.syncMode === 'firestore'
        ? 'Firebase Firestore no está configurado todavía.'
        : isNativeWithoutServer
          ? 'En la APK autónoma, usa "Transferir cartera (QR directo)" para pasar tus posiciones al instante, o configura Firebase Firestore / la URL de tu servidor local para sincronizar.'
          : 'La sincronización está desactivada.';
    store.setSyncMeta({
      syncStatus: 'disabled',
      syncBackendName: isNativeWithoutServer ? 'Solo local (sin nube)' : 'Desactivada',
      syncError: null,
    });
    return { ok: false, message: msg };
  }

  const code = store.settings.portfolioCode;
  const docId = await deriveVaultDocId(code);
  store.setSyncMeta({ syncStatus: 'syncing', syncBackendName: adapter.name, syncError: null });

  try {
    const remote = await adapter.fetchOnce(docId);
    if (remote && (remote.revision > store.syncRevision || store.settings.isDemoData)) {
      await applyRemoteDoc(remote, code);
      return { ok: true, message: `Cartera actualizada desde ${adapter.name} (rev. ${remote.revision}).` };
    }
    await pushLocalState(adapter, docId, code);
    const updatedRev = usePortfolioStore.getState().syncRevision;
    return { ok: true, message: `Cartera cifrada y sincronizada en ${adapter.name} (rev. ${updatedRev}).` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'No se pudo conectar al servidor de sincronización.';
    store.setSyncMeta({
      syncStatus: navigator.onLine ? 'error' : 'offline',
      syncError: msg,
    });
    return { ok: false, message: msg };
  }
}

export async function linkDeviceWithCode(rawInput: string): Promise<{ ok: boolean; message: string }> {
  const parsed = parseQrPayload(rawInput);
  if (!parsed) {
    return {
      ok: false,
      message: 'Código o QR no válido. Asegúrate de escanear un QR de Folio o pegar el código completo.',
    };
  }

  isLinking = true;
  try {
    const store = usePortfolioStore.getState();

    // Auto-configure Firebase Firestore from the scanned QR when no .env config exists
    let firebaseAutoConfigured = false;
    if (parsed.firebaseConfig && getActiveFirebaseConfig().source !== 'env') {
      saveFirebaseConfig(parsed.firebaseConfig);
      firebaseAutoConfigured = true;
    }

    if (parsed.kind === 'snapshot') {
      store.linkPortfolioCode(parsed.code);
      store.applyRemoteSyncData(
        {
          holdings: parsed.holdings,
          transactions: [],
          snapshots: [],
          syncedSettings: {
            baseCurrency: 'EUR',
            irpfPct: parsed.irpfPct ?? store.settings.irpfPct,
            defaultWithholdingPct: parsed.defaultWithholdingPct ?? store.settings.defaultWithholdingPct,
            incomeDisplayMode: store.settings.incomeDisplayMode,
          },
        },
        0,
        new Date().toISOString(),
      );
      store.processPendingCashInterest();
      void refreshPortfolioMarketData({ includeFunds: true, force: true });
      const extraFb = firebaseAutoConfigured
        ? ' Además se ha configurado Firebase Firestore automáticamente.'
        : '';
      return {
        ok: true,
        message: `¡Cartera transferida desde el QR! Se han cargado ${parsed.holdings.length} posiciones.${extraFb}`,
      };
    }

    // kind === 'sync_code'
    store.linkPortfolioCode(parsed.code);
    const adapter = await resolveAdapter();

    if (!adapter) {
      store.setSyncMeta({
        syncStatus: 'disabled',
        syncBackendName:
          isNativeCapacitor() && !getApiBaseUrl() ? 'Solo local (sin nube)' : 'Desactivada',
        syncError: null,
      });
      return {
        ok: false,
        message:
          'Código vinculado, pero este dispositivo no tiene nube ni servidor configurado para descargar tus posiciones. En el primer dispositivo, selecciona la pestaña "Transferir cartera (QR directo)" y vuelve a escanear, o configura Firebase Firestore.',
      };
    }

    store.setSyncMeta({ syncStatus: 'connecting', syncBackendName: adapter.name, syncError: null });
    try {
      const docId = await deriveVaultDocId(parsed.code);
      const remote = await adapter.fetchOnce(docId);
      if (remote) {
        await applyRemoteDoc(remote, parsed.code);
        const extraFb = firebaseAutoConfigured ? ' (Firebase configurado desde el QR).' : '';
        return {
          ok: true,
          message: `¡Dispositivo vinculado! Se han descargado tus posiciones desde ${adapter.name} (rev. ${remote.revision}).${extraFb}`,
        };
      }

      // Never overwrite an empty remote vault with untouched demo holdings from Device 2
      store.setSyncMeta({ syncStatus: 'synced', syncError: null });
      return {
        ok: false,
        message: `Código vinculado, pero todavía no hay datos subidos en ${adapter.name}. Pulsa "Sincronizar ahora" en tu primer dispositivo (o usa "Transferir cartera (QR directo)") y vuelve a intentarlo.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al vincular con el servidor.';
      store.setSyncMeta({ syncStatus: 'error', syncError: msg });
      return { ok: false, message: msg };
    }
  } finally {
    isLinking = false;
    triggerSyncReconnect();
  }
}

export function triggerSyncReconnect(): void {
  configVersion += 1;
  window.dispatchEvent(new CustomEvent('patrimonio-sync-reconnect', { detail: configVersion }));
}

export function usePortfolioSync(): void {
  const portfolioCode = usePortfolioStore((s) => s.settings.portfolioCode);
  const syncMode = usePortfolioStore((s) => s.settings.syncMode);
  const lastLocalMutationAt = usePortfolioStore((s) => s.lastLocalMutationAt);

  // Handle ?link=<CODE> deep link once on initial boot
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const linkParam = url.searchParams.get('link');
      if (linkParam) {
        void linkDeviceWithCode(linkParam);
        url.searchParams.delete('link');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignore URL parse error
    }
  }, []);

  // Connect active sync adapter & subscribe to live updates
  useEffect(() => {
    let cancelled = false;
    lastKnownDeviceId = getDeviceId();

    const start = async () => {
      if (isLinking) return;
      cleanupSubscription();
      const adapter = await resolveAdapter();
      const store = usePortfolioStore.getState();

      if (!adapter) {
        activeAdapter = null;
        activeDocId = null;
        const isNativeWithoutServer = isNativeCapacitor() && !getApiBaseUrl() && syncMode !== 'off';
        store.setSyncMeta({
          syncStatus: 'disabled',
          syncBackendName:
            syncMode === 'firestore'
              ? 'Firestore sin configurar'
              : isNativeWithoutServer
                ? 'Solo local (sin nube)'
                : 'Desactivada',
          syncError: null,
        });
        return;
      }

      activeAdapter = adapter;
      const docId = await deriveVaultDocId(portfolioCode);
      if (cancelled) return;
      activeDocId = docId;

      store.setSyncMeta({ syncStatus: 'connecting', syncBackendName: adapter.name, syncError: null });

      activeUnsub = adapter.subscribe(docId, {
        onConnected: () => {
          if (cancelled) return;
          const st = usePortfolioStore.getState();
          if (st.syncStatus === 'connecting' || st.syncStatus === 'offline') {
            st.setSyncMeta({ syncStatus: 'synced', syncError: null });
          }
        },
        onDocument: (remoteDoc) => {
          if (cancelled) return;
          void applyRemoteDoc(remoteDoc, portfolioCode).catch((err) => {
            usePortfolioStore.getState().setSyncMeta({
              syncStatus: 'error',
              syncError: err instanceof Error ? err.message : 'Error al descifrar cambios remotos',
            });
          });
        },
        onError: (err) => {
          if (cancelled) return;
          usePortfolioStore.getState().setSyncMeta({
            syncStatus: navigator.onLine ? 'error' : 'offline',
            syncError: err.message,
          });
        },
      });

      // Initial pull/push reconcile
      try {
        const remote = await adapter.fetchOnce(docId);
        if (cancelled) return;
        const current = usePortfolioStore.getState();
        if (remote) {
          if (remote.revision > current.syncRevision || current.settings.isDemoData) {
            await applyRemoteDoc(remote, portfolioCode);
          } else {
            current.setSyncMeta({ syncStatus: 'synced', syncError: null, lastCloudSyncAt: remote.updatedAt });
          }
        } else {
          // Initialize remote encrypted vault only if user has real (non-demo) data.
          // Also handle upgrades from v0.2.0 where edits bumped lastLocalMutationAt without clearing isDemoData.
          const hasRealLocalData =
            current.holdings.length > 0 &&
            (!current.settings.isDemoData || current.lastLocalMutationAt > 0);
          if (hasRealLocalData) {
            await pushLocalState(adapter, docId, portfolioCode, Math.max(1, current.syncRevision || 1));
          } else {
            current.setSyncMeta({ syncStatus: 'synced', syncError: null });
          }
        }
      } catch (err) {
        if (cancelled) return;
        usePortfolioStore.getState().setSyncMeta({
          syncStatus: navigator.onLine ? 'error' : 'offline',
          syncError: err instanceof Error ? err.message : 'Sin conexión con sincronización',
        });
      }
    };

    void start();

    const onReconnect = () => void start();
    const onOnline = () => void start();
    const onOffline = () => {
      usePortfolioStore.getState().setSyncMeta({ syncStatus: 'offline' });
    };

    window.addEventListener('patrimonio-sync-reconnect', onReconnect);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      cleanupSubscription();
      window.removeEventListener('patrimonio-sync-reconnect', onReconnect);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [portfolioCode, syncMode]);

  // Debounced push on local mutations
  useEffect(() => {
    if (lastLocalMutationAt === 0) return;
    if (!activeAdapter || !activeDocId) return;

    if (pushTimer !== null) window.clearTimeout(pushTimer);
    const adapter = activeAdapter;
    const docId = activeDocId;
    pushTimer = window.setTimeout(() => {
      void pushLocalState(adapter, docId, portfolioCode);
    }, 700);

    return () => {
      if (pushTimer !== null) window.clearTimeout(pushTimer);
    };
  }, [lastLocalMutationAt, portfolioCode]);
}
