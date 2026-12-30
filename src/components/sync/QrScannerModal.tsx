import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, ImagePlus, X } from 'lucide-react';

interface QrScannerModalProps {
  onScan: (decodedText: string) => void;
  onClose: () => void;
}

const SCANNER_REGION_ID = 'patrimonio-qr-reader';

export function QrScannerModal({ onScan, onClose }: QrScannerModalProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const handledRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    const scanner = new Html5Qrcode(SCANNER_REGION_ID);
    scannerRef.current = scanner;

    const startCamera = async () => {
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            if (handledRef.current) return;
            handledRef.current = true;
            void scanner
              .stop()
              .catch(() => undefined)
              .finally(() => onScan(decodedText));
          },
          () => {
            // Ignore per-frame decode misses
          },
        );
        if (mounted) setStarting(false);
      } catch (err) {
        if (mounted) {
          setStarting(false);
          setError(
            err instanceof Error && err.message.toLowerCase().includes('permission')
              ? 'Permiso de cámara denegado. Puedes autorizarla o subir una foto del código QR.'
              : 'No se pudo iniciar la cámara (en móvil requiere HTTPS o localhost). Puedes subir una foto del QR.',
          );
        }
      }
    };

    void startCamera();

    return () => {
      mounted = false;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        if (instance.isScanning) {
          void instance.stop().catch(() => undefined).finally(() => {
            try {
              instance.clear();
            } catch {
              // ignore
            }
          });
        } else {
          try {
            instance.clear();
          } catch {
            // ignore
          }
        }
      }
    };
  }, [onScan]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);

    try {
      const instance = scannerRef.current ?? new Html5Qrcode(SCANNER_REGION_ID);
      if (instance.isScanning) {
        await instance.stop().catch(() => undefined);
      }
      const decoded = await instance.scanFile(file, true);
      if (!handledRef.current) {
        handledRef.current = true;
        onScan(decoded);
      }
    } catch {
      setError('No se detectó ningún código QR válido en esa imagen.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm space-y-4 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <Camera className="h-4 w-4 text-emerald-500" />
            Escanear QR de cartera
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            aria-label="Cerrar escáner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-black">
          <div id={SCANNER_REGION_ID} className="min-h-[260px] w-full" />
        </div>

        {starting && (
          <p className="text-center text-xs text-[var(--text-muted)]">Iniciando cámara trasera…</p>
        )}

        {error && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-white hover:bg-emerald-600"
          >
            <ImagePlus className="h-4 w-4" />
            Subir foto QR
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 text-xs font-semibold text-[var(--text-secondary)]"
          >
            Cancelar
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
        </div>
      </div>
    </div>
  );
}
