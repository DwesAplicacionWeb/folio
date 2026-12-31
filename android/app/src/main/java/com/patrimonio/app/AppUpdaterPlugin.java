package com.patrimonio.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String UPDATES_DIR = "updates";
    private static final String APK_FILENAME = "folio-update.apk";
    private static final String ALLOWED_PREFIX = "https://github.com/dwesaplicacionweb/folio/";
    private static final long MIN_APK_BYTES = 100_000L;
    private static final int MAX_REDIRECTS = 5;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    public static void cleanupUpdatesDir(Context context) {
        try {
            File dir = new File(context.getCacheDir(), UPDATES_DIR);
            if (!dir.exists()) return;
            File[] children = dir.listFiles();
            if (children != null) {
                for (File child : children) {
                    //noinspection ResultOfMethodCallIgnored
                    child.delete();
                }
            }
            //noinspection ResultOfMethodCallIgnored
            dir.delete();
        } catch (Exception ignored) {
            // Safe best-effort cleanup
        }
    }

    private File getApkFile() {
        File dir = new File(getContext().getCacheDir(), UPDATES_DIR);
        return new File(dir, APK_FILENAME);
    }

    private boolean hasInstallPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void launchInstaller(File apkFile) {
        Context ctx = getContext();
        Uri contentUri = FileProvider.getUriForFile(
            ctx,
            ctx.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private boolean isValidApkFile(File file) {
        if (!file.exists() || file.length() < MIN_APK_BYTES) return false;
        try (FileInputStream fis = new FileInputStream(file)) {
            int b0 = fis.read();
            int b1 = fis.read();
            return b0 == 0x50 && b1 == 0x4B; // PK zip/apk magic header
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasInstallPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo abrir los ajustes de instalación: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void cleanupUpdates(PluginCall call) {
        cleanupUpdatesDir(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void installDownloaded(PluginCall call) {
        File apkFile = getApkFile();
        if (!isValidApkFile(apkFile)) {
            cleanupUpdatesDir(getContext());
            JSObject ret = new JSObject();
            ret.put("status", "missing");
            call.resolve(ret);
            return;
        }

        if (!hasInstallPermission()) {
            JSObject ret = new JSObject();
            ret.put("status", "permission_required");
            call.resolve(ret);
            return;
        }

        try {
            launchInstaller(apkFile);
            JSObject ret = new JSObject();
            ret.put("status", "installing");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("No se pudo abrir el instalador de Android: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || !rawUrl.toLowerCase(Locale.ROOT).startsWith(ALLOWED_PREFIX)) {
            call.reject("URL de actualización no permitida.");
            return;
        }

        final String startUrl = rawUrl;
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                cleanupUpdatesDir(getContext());
                File dir = new File(getContext().getCacheDir(), UPDATES_DIR);
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("No se pudo crear la carpeta temporal de actualización.");
                }
                File apkFile = new File(dir, APK_FILENAME);

                String currentUrl = startUrl;
                int responseCode = -1;
                for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                    if (!currentUrl.toLowerCase(Locale.ROOT).startsWith("https://")) {
                        throw new SecurityException("Redirección insegura bloqueada.");
                    }
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15_000);
                    conn.setReadTimeout(30_000);
                    conn.setRequestProperty("User-Agent", "Folio-Updater");
                    conn.setRequestProperty("Accept", "application/octet-stream");
                    responseCode = conn.getResponseCode();

                    if (
                        responseCode == HttpURLConnection.HTTP_MOVED_PERM ||
                        responseCode == HttpURLConnection.HTTP_MOVED_TEMP ||
                        responseCode == HttpURLConnection.HTTP_SEE_OTHER ||
                        responseCode == 307 ||
                        responseCode == 308
                    ) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.isEmpty()) {
                            throw new IllegalStateException("Redirección vacía al descargar la APK.");
                        }
                        if (location.startsWith("/")) {
                            location = url.getProtocol() + "://" + url.getHost() + location;
                        }
                        currentUrl = location;
                        continue;
                    }
                    break;
                }

                if (conn == null || responseCode < 200 || responseCode >= 300) {
                    throw new IllegalStateException("Error de descarga HTTP " + responseCode);
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPercent = -1;
                long lastEmitMs = 0L;

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(apkFile)
                ) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloaded += read;

                        int percent = totalBytes > 0
                            ? (int) Math.min(100, (downloaded * 100L) / totalBytes)
                            : 0;
                        long now = System.currentTimeMillis();
                        if (
                            percent == 100 ||
                            percent >= lastPercent + 2 ||
                            now - lastEmitMs >= 150
                        ) {
                            lastPercent = percent;
                            lastEmitMs = now;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            progress.put("downloadedBytes", downloaded);
                            progress.put("totalBytes", Math.max(0L, totalBytes));
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                    out.flush();
                } finally {
                    conn.disconnect();
                    conn = null;
                }

                if (!isValidApkFile(apkFile)) {
                    cleanupUpdatesDir(getContext());
                    throw new IllegalStateException("El archivo descargado no es una APK válida.");
                }

                if (!hasInstallPermission()) {
                    JSObject ret = new JSObject();
                    ret.put("status", "permission_required");
                    call.resolve(ret);
                    return;
                }

                launchInstaller(apkFile);
                JSObject ret = new JSObject();
                ret.put("status", "installing");
                call.resolve(ret);
            } catch (Exception e) {
                if (conn != null) {
                    conn.disconnect();
                }
                cleanupUpdatesDir(getContext());
                call.reject(
                    e.getMessage() != null ? e.getMessage() : "Error al descargar la actualización.",
                    e
                );
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
