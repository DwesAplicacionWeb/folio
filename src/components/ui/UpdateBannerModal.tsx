import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { dismissUpdateVersion, type UpdateCheckResult } from '../../lib/updateChecker.ts';
import { isNativeCapacitor } from '../../lib/apiBase.ts';
import {
  canInstallUnknownApps,
  downloadAndInstallApk,
  installDownloadedApk,
  openInstallPermissionSettings,
  type DownloadProgress,
} from '../../lib/nativeUpdater.ts';
import { formatFullDate } from '../../lib/format.ts';

interface UpdateBannerModalProps {
  update: UpdateCheckResult;
  onClose: () => void;
}

type UpdatePhase = 'idle' | 'downloading' | 'permission_required' | 'installing' | 'error';

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function UpdateBannerModal({ update, onClose }: UpdateBannerModalProps) {
  const isNative = isNativeCapacitor();
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDismiss = () => {
    if (phase === 'downloading') return;
    if (update.latestVersion) {
      dismissUpdateVersion(update.latestVersion);
    }
    onClose();
  };

  const handleInAppUpdate = async () => {
    if (!update.apkDownloadUrl) return;
    setPhase('downloading');
    setProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
    setErrorMsg(null);
    try {
      const res = await downloadAndInstallApk(update.apkDownloadUrl, (p) => {
        setProgress(p);
      });
      setPhase(res.status === 'permission_required' ? 'permission_required' : 'installing');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo descargar la actualización.',
      );
      setPhase('error');
    }
  };

  const handleOpenPermission = async () => {
    try {
      await openInstallPermissionSettings();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo abrir Ajustes.');
      setPhase('error');
    }
  };

  const handleRetryInstall = async () => {
    setErrorMsg(null);
    try {
      const res = await installDownloadedApk();
      if (res.status === 'missing') {
        await handleInAppUpdate();
      } else {
        setPhase(res.status);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo abrir el instalador.');
      setPhase('error');
    }
  };

  // Auto-resume installation as soon as the user returns from Android's install permission screen
  useEffect(() => {
    if (!isNative || phase !== 'permission_required') return;
    const checkAndInstall = async () => {
      const granted = await canInstallUnknownApps();
      if (granted) {
        await handleRetryInstall();
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void checkAndInstall();
      }
    };
    const onFocus = () => {
      void checkAndInstall();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  });

  const formattedNotes = (update.releaseNotes ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 14);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-xs sm:items-center">
      <div className="w-full max-w-md space-y-4 rounded-3xl border border-emerald-500/30 bg-[var(--bg-card)] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold leading-tight">Nueva versión disponible</h2>
              <p className="mt-0.5 text-xs font-medium text-emerald-400 tabular-nums">
                v{update.currentVersion} → v{update.latestVersion}
                {update.publishedAt ? (
                  <span className="ml-1.5 text-[var(--text-muted)]">
                    · {formatFullDate(update.publishedAt.slice(0, 10))}
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          {phase !== 'downloading' && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {formattedNotes.length > 0 && phase !== 'downloading' && (
          <div className="surface-elevated max-h-44 space-y-1.5 overflow-y-auto rounded-2xl p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {formattedNotes.map((line, idx) => (
              <p
                key={idx}
                className={line.startsWith('#') ? 'pt-1 font-bold text-[var(--text-primary)]' : ''}
              >
                {line.replace(/^#+\s*/, '').replace(/\*\*/g, '')}
              </p>
            ))}
          </div>
        )}

        {phase === 'downloading' && (
          <div className="surface-elevated space-y-2.5 rounded-2xl p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-2 text-emerald-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Descargando actualización…
              </span>
              <span className="tabular-nums text-[var(--text-primary)]">
                {progress && progress.totalBytes > 0
                  ? `${progress.percent}%`
                  : progress
                    ? formatMb(progress.downloadedBytes)
                    : '0%'}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/20">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                style={{
                  width: `${progress && progress.totalBytes > 0 ? Math.max(4, progress.percent) : 35}%`,
                }}
              />
            </div>
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {progress && progress.totalBytes > 0
                ? `${formatMb(progress.downloadedBytes)} / ${formatMb(progress.totalBytes)} · Se limpiará automáticamente al terminar`
                : 'Descarga temporal en caché privada (sin residuos en Descargas)'}
            </p>
          </div>
        )}

        {phase === 'permission_required' && (
          <div className="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <p className="flex items-center gap-1.5 font-bold text-amber-300">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              Permiso único requerido
            </p>
            <p className="leading-relaxed">
              Activa <strong>Permitir desde esta fuente</strong> para que Folio pueda instalar
              actualizaciones directamente. Al volver atrás, se abrirá el instalador solo.
            </p>
          </div>
        )}

        {phase === 'installing' && (
          <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Instalador abierto. Al terminar, el archivo temporal se eliminará automáticamente
              al abrir la app.
            </span>
          </div>
        )}

        {phase === 'error' && errorMsg && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="space-y-2">
          {isNative && update.apkDownloadUrl ? (
            <>
              {(phase === 'idle' || phase === 'error') && (
                <button
                  type="button"
                  onClick={() => void handleInAppUpdate()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-white transition hover:bg-emerald-600 active:scale-[0.99]"
                >
                  <Download className="h-4 w-4" />
                  {phase === 'error' ? 'Reintentar actualización' : 'Actualizar ahora'}
                </button>
              )}

              {phase === 'permission_required' && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleOpenPermission()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400 active:scale-[0.99]"
                  >
                    <ShieldAlert className="h-4 w-4" />
                    Permitir instalar desde Folio
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRetryInstall()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-xs font-bold text-emerald-400"
                  >
                    Ya lo activé · Instalar ahora
                  </button>
                </>
              )}

              {phase === 'installing' && (
                <button
                  type="button"
                  onClick={() => void handleRetryInstall()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-xs font-bold text-emerald-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  Volver a abrir instalador
                </button>
              )}

              {phase === 'error' && (
                <a
                  href={update.apkDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2.5 text-xs font-bold text-emerald-400"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Descargar desde el navegador
                </a>
              )}
            </>
          ) : (
            update.apkDownloadUrl && (
              <a
                href={update.apkDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-3 text-sm font-bold text-emerald-400 transition hover:bg-emerald-500/25 active:scale-[0.99]"
              >
                <Download className="h-4 w-4" />
                Descargar nueva APK
              </a>
            )
          )}

          {update.releaseUrl && phase !== 'downloading' && (
            <a
              href={update.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                !isNative || !update.apkDownloadUrl
                  ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
              }`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Ver en GitHub
            </a>
          )}

          {phase !== 'downloading' && (
            <button
              type="button"
              onClick={handleDismiss}
              className="w-full rounded-xl py-2 text-xs font-semibold text-[var(--text-muted)] transition hover:text-[var(--text-secondary)]"
            >
              Más tarde
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
