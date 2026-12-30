import { isNativeCapacitor } from './apiBase.ts';

export async function exportTextFile(
  content: string,
  filename: string,
  mime: string,
): Promise<{ ok: boolean; message: string }> {
  if (isNativeCapacitor()) {
    try {
      const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);

      const written = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });

      await Share.share({
        title: filename,
        files: [written.uri],
        dialogTitle: 'Guardar o compartir copia de seguridad',
      });

      return { ok: true, message: `Archivo ${filename} listo para guardar o compartir.` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel/i.test(msg)) {
        return { ok: true, message: 'Exportación cancelada.' };
      }

      try {
        await navigator.clipboard.writeText(content);
        return {
          ok: true,
          message:
            'No se pudo abrir el menú de compartir; la copia de seguridad se ha copiado al portapapeles.',
        };
      } catch {
        return { ok: false, message: `No se pudo exportar ${filename}: ${msg}` };
      }
    }
  }

  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { ok: true, message: `Archivo ${filename} descargado.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `No se pudo descargar ${filename}.`,
    };
  }
}
