import { lazy, Suspense, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Activity,
  Camera,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { SyncBackendMode } from '../types/portfolio.ts';
import { usePortfolioStore } from '../store/usePortfolioStore.ts';
import { refreshPortfolioMarketData } from '../lib/marketClient.ts';
import { clearApiBaseUrl, getApiBaseUrl, isNativeCapacitor, setApiBaseUrl } from '../lib/apiBase.ts';
import {
  APP_VERSION,
  GITHUB_REPO,
  checkForGitHubUpdate,
  type UpdateCheckResult,
} from '../lib/updateChecker.ts';
import {
  forceSyncNow,
  linkDeviceWithCode,
  triggerSyncReconnect,
} from '../lib/sync/syncEngine.ts';
import {
  clearFirebaseConfig,
  getActiveFirebaseConfig,
  parseFirebaseConfigInput,
  saveFirebaseConfig,
} from '../lib/sync/firebaseConfig.ts';
import { formatRelativeTime } from '../lib/format.ts';
import { exportTextFile } from '../lib/nativeExport.ts';
import { buildDirectTransferQrPayload, buildSyncQrPayload } from '../lib/vaultCrypto.ts';

const QrScannerModal = lazy(() =>
  import('../components/sync/QrScannerModal.tsx').then((m) => ({ default: m.QrScannerModal })),
);

const SYNC_STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  synced: { text: 'Sincronizado', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' },
  syncing: { text: 'Sincronizando…', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  connecting: { text: 'Conectando…', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  offline: { text: 'Sin conexión', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  error: { text: 'Error sync', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
  disabled: { text: 'Desactivada', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
};

interface SettingsPageProps {
  onUpdateFound?: (res: UpdateCheckResult) => void;
}

export function SettingsPage({ onUpdateFound }: SettingsPageProps = {}) {
  const settings = usePortfolioStore((s) => s.settings);
  const holdings = usePortfolioStore((s) => s.holdings);
  const fxSource = usePortfolioStore((s) => s.fxSource);
  const fxRates = usePortfolioStore((s) => s.fxRates);
  const apiHealth = usePortfolioStore((s) => s.apiHealth);
  const isRefreshing = usePortfolioStore((s) => s.isRefreshing);
  const syncStatus = usePortfolioStore((s) => s.syncStatus);
  const syncBackendName = usePortfolioStore((s) => s.syncBackendName);
  const syncRevision = usePortfolioStore((s) => s.syncRevision);
  const syncError = usePortfolioStore((s) => s.syncError);
  const lastCloudSyncAt = usePortfolioStore((s) => s.lastCloudSyncAt);
  const updateSettings = usePortfolioStore((s) => s.updateSettings);
  const setSyncMode = usePortfolioStore((s) => s.setSyncMode);
  const exportBackupJson = usePortfolioStore((s) => s.exportBackupJson);
  const importBackupJson = usePortfolioStore((s) => s.importBackupJson);
  const exportHoldingsCsv = usePortfolioStore((s) => s.exportHoldingsCsv);
  const clearPortfolio = usePortfolioStore((s) => s.clearPortfolio);
  const loadDemoPortfolio = usePortfolioStore((s) => s.loadDemoPortfolio);
  const regeneratePortfolioCode = usePortfolioStore((s) => s.regeneratePortfolioCode);

  const [copied, setCopied] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [proxyInput, setProxyInput] = useState(() => getApiBaseUrl());
  const [showScanner, setShowScanner] = useState(false);
  const [showFirebaseForm, setShowFirebaseForm] = useState(false);
  const [showPasteJson, setShowPasteJson] = useState(false);
  const [pasteJsonText, setPasteJsonText] = useState('');
  const [qrMode, setQrMode] = useState<'snapshot' | 'sync'>(() =>
    isNativeCapacitor() && !getActiveFirebaseConfig().config && !getApiBaseUrl()
      ? 'snapshot'
      : 'sync',
  );
  const [fbText, setFbText] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [lastUpdateResult, setLastUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fbInfo = getActiveFirebaseConfig();
  const syncBadge = SYNC_STATUS_LABEL[syncStatus] ?? SYNC_STATUS_LABEL.disabled;

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    const res = await checkForGitHubUpdate(true);
    setCheckingUpdate(false);
    setLastUpdateResult(res);
    if (res.status === 'update_available') {
      onUpdateFound?.(res);
      setStatusMsg({ type: 'ok', text: `¡Nueva versión disponible: v${res.latestVersion}!` });
    } else if (res.status === 'up_to_date') {
      setStatusMsg({ type: 'ok', text: `Tienes la última versión instalada (v${res.currentVersion}).` });
    } else {
      setStatusMsg({ type: 'err', text: res.error ?? 'No se pudo comprobar actualizaciones.' });
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(settings.portfolioCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMsg({ type: 'err', text: 'No se pudo copiar automáticamente. Cópialo manualmente.' });
    }
  };

  const handleForceSync = async () => {
    setSyncBusy(true);
    const res = await forceSyncNow();
    setSyncBusy(false);
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSyncBusy(true);
    const res = await linkDeviceWithCode(linkInput);
    setSyncBusy(false);
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok) setLinkInput('');
  };

  const handleQrScanned = async (decoded: string) => {
    setShowScanner(false);
    setSyncBusy(true);
    const res = await linkDeviceWithCode(decoded);
    setSyncBusy(false);
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleSaveFirebase = () => {
    const parsed = parseFirebaseConfigInput(fbText);
    if (!parsed.config) {
      setStatusMsg({ type: 'err', text: parsed.error ?? 'Configuración inválida' });
      return;
    }
    saveFirebaseConfig(parsed.config);
    setFbText('');
    setShowFirebaseForm(false);
    triggerSyncReconnect();
    setStatusMsg({
      type: 'ok',
      text: `Firebase Firestore conectado al proyecto "${parsed.config.projectId}".`,
    });
  };

  const handleClearFirebase = () => {
    clearFirebaseConfig();
    triggerSyncReconnect();
    setStatusMsg({
      type: 'ok',
      text: 'Configuración local de Firebase eliminada. Se usará red local (SSE).',
    });
  };

  const handleExportJson = async () => {
    const date = new Date().toISOString().slice(0, 10);
    const res = await exportTextFile(
      exportBackupJson(),
      `folio-backup-${date}.json`,
      'application/json',
    );
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleExportCsv = async () => {
    const date = new Date().toISOString().slice(0, 10);
    const res = await exportTextFile(
      exportHoldingsCsv(),
      `folio-posiciones-${date}.csv`,
      'text/csv;charset=utf-8',
    );
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
  };

  const handleCopyBackupJson = async () => {
    try {
      await navigator.clipboard.writeText(exportBackupJson());
      setStatusMsg({ type: 'ok', text: 'Copia JSON copiada al portapapeles.' });
    } catch {
      setStatusMsg({
        type: 'err',
        text: 'No se pudo copiar automáticamente. Usa "Exportar JSON".',
      });
    }
  };

  const handleImportPastedJson = () => {
    const res = importBackupJson(pasteJsonText);
    setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
    if (res.ok) {
      setPasteJsonText('');
      setShowPasteJson(false);
      void refreshPortfolioMarketData({ includeFunds: true, force: true });
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = importBackupJson(text);
      setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) {
        void refreshPortfolioMarketData({ includeFunds: true, force: true });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const syncQrPayload = buildSyncQrPayload(settings.portfolioCode, fbInfo.config);
  const snapshotResult = buildDirectTransferQrPayload({
    portfolioCode: settings.portfolioCode,
    holdings,
    irpfPct: settings.irpfPct,
    defaultWithholdingPct: settings.defaultWithholdingPct,
    firebaseConfig: fbInfo.config,
  });

  return (
    <div className="space-y-4">
      {statusMsg && (
        <div
          className={`rounded-2xl border px-3.5 py-2.5 text-xs font-medium ${
            statusMsg.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Secret portfolio code & QR + Live E2E sync */}
      <section className="surface-card space-y-4 rounded-3xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <KeyRound className="h-4 w-4 text-emerald-500" />
              Sincronización y QR (sin cuenta)
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
                <Lock className="h-3 w-3" /> E2E AES-256-GCM
              </span>
              <span>· {syncBackendName}</span>
              {syncRevision > 0 && <span className="tabular-nums">· Rev. {syncRevision}</span>}
            </p>
          </div>
          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${syncBadge.cls}`}>
            {syncBadge.text}
          </span>
        </div>

        {syncError && (
          <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-[11px] text-rose-400">
            {syncError}
          </p>
        )}

        {isNativeCapacitor() && syncStatus === 'disabled' && settings.syncMode !== 'off' && (
          <p className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-300">
            <strong>APK autónoma:</strong> para pasar tu cartera al instante sin configurar nada usa la pestaña{' '}
            <strong>Transferir cartera (QR directo)</strong>. Para sincronización automática en tiempo real, configura Firebase Firestore abajo o la URL de tu servidor local (ej.{' '}
            <code className="rounded bg-black/20 px-1">http://192.168.x.x:5173</code>).
          </p>
        )}

        {/* 2-tab QR mode selector */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[var(--bg-elevated)] p-1 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setQrMode('snapshot')}
            className={`rounded-xl py-2 px-2 transition ${
              qrMode === 'snapshot'
                ? 'bg-emerald-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Transferir cartera (QR directo)
          </button>
          <button
            type="button"
            onClick={() => setQrMode('sync')}
            className={`rounded-xl py-2 px-2 transition ${
              qrMode === 'sync'
                ? 'bg-emerald-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Sincronizar en tiempo real
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          {qrMode === 'snapshot' ? (
            <>
              {snapshotResult.tooLarge || !snapshotResult.payload ? (
                <div className="w-full rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-center text-[11px] text-amber-300">
                  Tu cartera ({snapshotResult.bytes} B) supera el límite de un QR directo. Usa{' '}
                  <strong>Exportar JSON</strong> abajo o configura <strong>Firebase Firestore</strong> para sincronización ilimitada.
                </div>
              ) : (
                <>
                  <div className="rounded-2xl bg-white p-3 shadow-xs shrink-0">
                    <QRCodeSVG value={snapshotResult.payload} size={216} level="L" marginSize={2} />
                  </div>
                  <p className="text-center text-[11px] text-[var(--text-secondary)]">
                    Incluye tus <strong>{holdings.length}</strong> posiciones y fiscalidad ({snapshotResult.bytes} B). Funciona <strong>100% sin servidor</strong> entre dos móviles.
                    {fbInfo.config ? ' Incluye también tu config de Firebase.' : ''}
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-white p-3 shadow-xs shrink-0">
                <QRCodeSVG
                  value={syncQrPayload}
                  size={fbInfo.config ? 184 : 144}
                  level={fbInfo.config ? 'L' : 'M'}
                  marginSize={2}
                />
              </div>
              {fbInfo.config && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                  <Check className="h-3 w-3" /> Incluye config Firebase
                </span>
              )}
              {syncStatus === 'disabled' && (
                <div className="w-full rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
                  Este QR solo copia el código secreto y necesita Firebase Firestore o un servidor Wi-Fi local. Para pasar tus posiciones ahora mismo, usa la pestaña{' '}
                  <strong>Transferir cartera (QR directo)</strong>.
                </div>
              )}
            </>
          )}

          <div className="w-full space-y-2.5">
            <div className="surface-elevated rounded-xl p-2.5 font-mono text-[11px] break-all leading-relaxed text-[var(--text-primary)]">
              {settings.portfolioCode}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-xs font-bold text-white transition hover:bg-emerald-600"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiado' : 'Copiar código'}
              </button>
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2 text-xs font-bold text-emerald-500 hover:bg-emerald-500/20"
              >
                <Camera className="h-3.5 w-3.5" />
                Escanear QR
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void handleForceSync()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 text-xs font-semibold text-[var(--text-primary)] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
                Sincronizar ahora
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('¿Generar un nuevo código secreto? Guárdalo antes si ya lo vinculaste en otro dispositivo.')) {
                    regeneratePortfolioCode();
                    setStatusMsg({ type: 'ok', text: 'Nuevo código secreto generado.' });
                  }
                }}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 text-xs font-semibold text-[var(--text-secondary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Regenerar
              </button>
            </div>
            {lastCloudSyncAt && (
              <p className="text-[10px] text-[var(--text-muted)]">
                Última sincronización: {formatRelativeTime(lastCloudSyncAt)}
              </p>
            )}
          </div>
        </div>

        <form onSubmit={(e) => void handleLinkSubmit(e)} className="flex gap-2">
          <input
            type="text"
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            placeholder="Pegar código o enlace de otro dispositivo…"
            className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-mono outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={syncBusy}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-bold text-emerald-500 hover:bg-emerald-500/20 disabled:opacity-60"
          >
            Vincular
          </button>
        </form>
      </section>

      {/* Firebase Firestore cloud config */}
      <section className="surface-card space-y-3 rounded-3xl p-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Cloud className="h-4 w-4 text-sky-400" />
            Nube global (Firebase Firestore)
          </h2>
          <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
            {fbInfo.source === 'env'
              ? 'Configurado (.env)'
              : fbInfo.source === 'local'
                ? `Activo (${fbInfo.config?.projectId})`
                : 'Solo red local'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 font-semibold">
          {([
            ['auto', 'Automático'],
            ['lan', 'Red local'],
            ['off', 'Desactivado'],
          ] as Array<[SyncBackendMode, string]>).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setSyncMode(m)}
              className={`rounded-xl border py-2 transition ${
                settings.syncMode === m
                  ? 'border-sky-500 bg-sky-500/15 text-sky-400'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Sin Firebase, dos dispositivos en la misma Wi-Fi se sincronizan al instante vía <strong>SSE local cifrado</strong>. Para sincronizar desde cualquier red (4G/5G), pega la configuración web de tu proyecto Firebase y despliega el archivo <code className="rounded bg-[var(--bg-elevated)] px-1">firestore.rules</code>.
        </p>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowFirebaseForm((v) => !v)}
            className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 font-semibold text-[var(--text-primary)]"
          >
            {showFirebaseForm ? 'Ocultar configuración' : 'Configurar Firebase Firestore'}
          </button>
          {fbInfo.source === 'local' && (
            <button
              type="button"
              onClick={handleClearFirebase}
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-semibold text-rose-400"
            >
              Quitar
            </button>
          )}
        </div>

        {showFirebaseForm && (
          <div className="space-y-2 pt-1">
            <textarea
              rows={5}
              value={fbText}
              onChange={(e) => setFbText(e.target.value)}
              placeholder={'{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "...",\n  "appId": "..."\n}'}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={handleSaveFirebase}
              className="w-full rounded-xl bg-sky-500 py-2.5 text-xs font-bold text-white hover:bg-sky-600"
            >
              Guardar y conectar Firestore
            </button>
          </div>
        )}
      </section>

      {/* Fiscal & display settings */}
      <section className="surface-card space-y-3 rounded-3xl p-4 text-xs">
        <h2 className="text-sm font-bold">Fiscalidad y visualización</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[var(--text-secondary)]">IRPF por defecto (%)</span>
            <input
              type="number"
              min={0}
              max={60}
              step={0.5}
              value={settings.irpfPct}
              onChange={(e) => updateSettings({ irpfPct: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[var(--text-secondary)]">Retención origen defecto (%)</span>
            <input
              type="number"
              min={0}
              max={60}
              step={0.5}
              value={settings.defaultWithholdingPct}
              onChange={(e) => updateSettings({ defaultWithholdingPct: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm tabular-nums outline-none"
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="surface-elevated rounded-xl px-3 py-2">
            <p className="text-[10px] text-[var(--text-muted)]">Divisa base</p>
            <p className="text-sm font-bold">EUR (€)</p>
          </div>
          <div className="surface-elevated rounded-xl px-3 py-2">
            <p className="text-[10px] text-[var(--text-muted)]">Refresco automático</p>
            <p className="text-sm font-bold tabular-nums">{settings.refreshIntervalSec} s</p>
          </div>
        </div>
        <label className="surface-elevated flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 cursor-pointer">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">Modo discreto (ocultar cantidades)</p>
            <p className="text-[10px] text-[var(--text-muted)]">Muestra solo porcentajes en cartera, ingresos y gráficas</p>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings.hideAmounts)}
            onChange={(e) => updateSettings({ hideAmounts: e.target.checked })}
            className="h-4 w-4 accent-emerald-500 shrink-0"
          />
        </label>
        <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
          Tipo de cambio actual ({fxSource}): 1 EUR = {(fxRates.USD ?? 0).toFixed(4)} USD · {(fxRates.GBP ?? 0).toFixed(4)} GBP · {(fxRates.CHF ?? 0).toFixed(4)} CHF
        </p>
      </section>

      {/* Backups */}
      <section className="surface-card space-y-3 rounded-3xl p-4 text-xs">
        <h2 className="text-sm font-bold">Copia de seguridad y datos</h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleExportJson()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 font-semibold hover:border-emerald-500/40"
          >
            <Download className="h-3.5 w-3.5 text-emerald-500" />
            Exportar JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 font-semibold hover:border-emerald-500/40"
          >
            <Upload className="h-3.5 w-3.5 text-sky-500" />
            Importar JSON
          </button>
          <button
            type="button"
            onClick={() => void handleCopyBackupJson()}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 font-semibold hover:border-emerald-500/40"
          >
            <Copy className="h-3.5 w-3.5 text-emerald-400" />
            Copiar JSON
          </button>
          <button
            type="button"
            onClick={() => setShowPasteJson((v) => !v)}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 font-semibold hover:border-sky-500/40"
          >
            <Upload className="h-3.5 w-3.5 text-sky-400" />
            {showPasteJson ? 'Cerrar pegado' : 'Pegar JSON'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 font-semibold hover:border-emerald-500/40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-indigo-400" />
            Exportar posiciones a CSV
          </button>
        </div>

        {showPasteJson && (
          <div className="space-y-2 pt-1">
            <textarea
              rows={5}
              value={pasteJsonText}
              onChange={(e) => setPasteJsonText(e.target.value)}
              placeholder='Pega aquí el contenido de tu copia JSON ({ "version": 1, "holdings": [...] })'
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={handleImportPastedJson}
              className="w-full rounded-xl bg-sky-500 py-2.5 text-xs font-bold text-white hover:bg-sky-600"
            >
              Importar JSON pegado
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              loadDemoPortfolio();
              void refreshPortfolioMarketData({ includeFunds: true, force: true });
              setStatusMsg({ type: 'ok', text: 'Cartera demo restaurada con tus 4 activos.' });
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2 font-semibold text-[var(--text-secondary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Cargar demo
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm('¿Vaciar completamente la cartera local? Puedes exportar JSON antes.')) {
                clearPortfolio();
                setStatusMsg({ type: 'ok', text: 'Cartera vaciada.' });
              }
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2 font-semibold text-rose-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Vaciar cartera
          </button>
        </div>
      </section>

      {/* Updates (GitHub Releases) */}
      <section className="surface-card space-y-3 rounded-3xl p-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Sparkles className="h-4 w-4 text-emerald-500" />
            Actualizaciones (GitHub)
          </h2>
          <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-[var(--text-primary)]">
            v{APP_VERSION}
          </span>
        </div>

        <p className="text-[11px] text-[var(--text-muted)]">
          Al abrir la app se comprueba automáticamente si hay una nueva release en{' '}
          <a
            href={`https://github.com/${GITHUB_REPO}/releases`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-500 hover:underline inline-flex items-center gap-0.5"
          >
            {GITHUB_REPO}
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
          .
        </p>

        {lastUpdateResult && (
          <p className="text-[11px] text-[var(--text-secondary)]">
            {lastUpdateResult.status === 'update_available'
              ? `Disponible: v${lastUpdateResult.latestVersion} (actual: v${lastUpdateResult.currentVersion})`
              : lastUpdateResult.status === 'up_to_date'
                ? `Al día · comprobado ${formatRelativeTime(lastUpdateResult.checkedAt)}`
                : `Error: ${lastUpdateResult.error ?? 'sin conexión'}`}
          </p>
        )}

        <button
          type="button"
          disabled={checkingUpdate}
          onClick={() => void handleCheckUpdates()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 py-2.5 font-bold text-emerald-500 transition hover:bg-emerald-500/20 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
          {checkingUpdate ? 'Buscando en GitHub…' : 'Buscar actualizaciones'}
        </button>
      </section>

      {/* API Health */}
      <section className="surface-card space-y-3 rounded-3xl p-4 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Activity className="h-4 w-4 text-sky-500" />
            Estado de APIs y caché
          </h2>
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void refreshPortfolioMarketData({ force: true, includeFunds: true })}
            className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-semibold"
          >
            <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            Forzar
          </button>
        </div>

        {apiHealth ? (
          <>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              Entradas en caché: <strong>{apiHealth.cacheEntries}</strong> · Respaldo stale: <strong>{apiHealth.staleEntries}</strong>
            </p>
            <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)]">
              {apiHealth.providers.map((p) => (
                <div key={p.provider} className="flex items-center justify-between px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${p.requests === 0 ? 'bg-slate-400' : p.ok ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                    <div>
                      <p className="font-semibold">{p.provider}</p>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        {p.requests === 0
                          ? 'Sin uso todavía'
                          : p.lastSuccess
                            ? `OK · ${formatRelativeTime(p.lastSuccess)} · ${p.avgLatencyMs} ms`
                            : p.errorMessage ?? 'Error'}
                      </p>
                    </div>
                  </div>
                  <span className="tabular-nums text-[10px] text-[var(--text-muted)]">
                    {p.requests - p.failures}/{p.requests}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="text-[11px] text-[var(--text-muted)]">Pulsa "Forzar" para comprobar el estado del proxy de mercado.</p>
        )}

        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
            Proxy externo de cotizaciones (opcional)
          </p>
          <p className="text-[10px] text-[var(--text-muted)]">
            {isNativeCapacitor()
              ? 'En la APK Android funciona de forma autónoma (CapacitorHttp nativo) sin servidor externo. Opcionalmente indica la URL de tu Cloudflare Worker o Vercel.'
              : 'Para PWA publicada en producción, indica la URL de tu proxy Cloudflare Worker o Vercel.'}
          </p>
          <div className="flex gap-2">
            <input
              type="url"
              value={proxyInput}
              onChange={(e) => setProxyInput(e.target.value)}
              placeholder="https://patrimonio-proxy.workers.dev"
              className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => {
                setApiBaseUrl(proxyInput);
                triggerSyncReconnect();
                void refreshPortfolioMarketData({ force: true, includeFunds: true });
                setStatusMsg({
                  type: 'ok',
                  text: proxyInput.trim()
                    ? 'URL de proxy/servidor guardada y reconectando sincronización.'
                    : 'Proxy externo eliminado (usando origen local/nativo).',
                });
              }}
              className="rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-[11px] font-bold text-sky-400"
            >
              Guardar
            </button>
            {proxyInput && (
              <button
                type="button"
                onClick={() => {
                  clearApiBaseUrl();
                  setProxyInput('');
                  triggerSyncReconnect();
                  void refreshPortfolioMarketData({ force: true, includeFunds: true });
                  setStatusMsg({ type: 'ok', text: 'Se ha restablecido el origen por defecto.' });
                }}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)]"
              >
                ×
              </button>
            )}
          </div>
        </div>
      </section>

      {showScanner && (
        <Suspense fallback={null}>
          <QrScannerModal
            onScan={(decoded) => void handleQrScanned(decoded)}
            onClose={() => setShowScanner(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
