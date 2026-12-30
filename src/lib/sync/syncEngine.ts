import { useEffect } from 'react';
import { usePortfolioStore } from '../../store/usePortfolioStore.ts';
import { getApiBaseUrl, isNativeCapacitor } from '../apiBase.ts';
import { refreshPortfolioMarketData } from '../marketClient.ts';
import { decryptVaultPayload, deriveVaultDocId, encryptVaultPayload, parseQrOrLinkCode } from '../vaultCrypto.ts';
import { getActiveFirebaseConfig } from './firebaseConfig.ts';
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
          ? 'En la APK autónoma, configura Firebase Firestore o la URL de tu servidor local para sincronizar.'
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
  const parsed = parseQrOrLinkCode(rawInput);
  if (!parsed) {
    return {
      ok: false,
      message: 'Código o QR no válido. Asegúrate de escanear un QR de Patrimonio o pegar el código completo.',
    };
  }

  const store = usePortfolioStore.getState();
  const adapter = await resolveAdapter();
  store.linkPortfolioCode(parsed);

  if (!adapter) {
    return {
      ok: true,
      message: 'Código guardado localmente. Activa sincronización para descargar la cartera remota.',
    };
  }

  store.setSyncMeta({ syncStatus: 'connecting', syncBackendName: adapter.name, syncError: null });
  try {
    const docId = await deriveVaultDocId(parsed);
    const remote = await adapter.fetchOnce(docId);
    if (remote) {
      await applyRemoteDoc(remote, parsed);
      return {
        ok: true,
        message: `¡Dispositivo vinculado! Se han descargado tus posiciones desde ${adapter.name} (rev. ${remote.revision}).`,
      };
    }

    await pushLocalState(adapter, docId, parsed, 1);
    return {
      ok: true,
      message: `Código vinculado. No existía copia remota todavía; se ha creado la bóveda cifrada en ${adapter.name}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error al vincular con el servidor.';
    store.setSyncMeta({ syncStatus: 'error', syncError: msg });
    return { ok: false, message: msg };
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
          // Initialize remote encrypted vault only if user has holdings (or already edited)
          await pushLocalState(adapter, docId, portfolioCode, Math.max(1, current.syncRevision || 1));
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
