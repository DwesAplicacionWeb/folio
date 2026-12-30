import { Download, ExternalLink, Sparkles, X } from 'lucide-react';
import { dismissUpdateVersion, type UpdateCheckResult } from '../../lib/updateChecker.ts';
import { isNativeCapacitor } from '../../lib/apiBase.ts';
import { formatFullDate } from '../../lib/format.ts';

interface UpdateBannerModalProps {
  update: UpdateCheckResult;
  onClose: () => void;
}

export function UpdateBannerModal({ update, onClose }: UpdateBannerModalProps) {
  const isNative = isNativeCapacitor();
  const handleDismiss = () => {
    if (update.latestVersion) {
      dismissUpdateVersion(update.latestVersion);
    }
    onClose();
  };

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
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {formattedNotes.length > 0 && (
          <div className="surface-elevated max-h-48 space-y-1.5 overflow-y-auto rounded-2xl p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {formattedNotes.map((line, idx) => (
              <p key={idx} className={line.startsWith('#') ? 'font-bold text-[var(--text-primary)] pt-1' : ''}>
                {line.replace(/^#+\s*/, '').replace(/\*\*/g, '')}
              </p>
            ))}
          </div>
        )}

        <div className="space-y-2">
          {update.apkDownloadUrl && (
            <a
              href={update.apkDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition active:scale-[0.99] ${
                isNative
                  ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                  : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
              }`}
            >
              <Download className="h-4 w-4" />
              Descargar nueva APK
            </a>
          )}

          {update.releaseUrl && (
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

          <button
            type="button"
            onClick={handleDismiss}
            className="w-full rounded-xl py-2 text-xs font-semibold text-[var(--text-muted)] transition hover:text-[var(--text-secondary)]"
          >
            Más tarde
          </button>
        </div>
      </div>
    </div>
  );
}
