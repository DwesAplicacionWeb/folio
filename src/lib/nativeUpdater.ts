import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNativeCapacitor } from './apiBase.ts';

export interface DownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

interface AppUpdaterPlugin {
  canInstallPackages(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  cleanupUpdates(): Promise<{ ok: boolean }>;
  installDownloaded(): Promise<{ status: 'installing' | 'permission_required' | 'missing' }>;
  downloadAndInstall(options: {
    url: string;
  }): Promise<{ status: 'installing' | 'permission_required' }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: DownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

export function isInAppUpdateSupported(): boolean {
  return isNativeCapacitor();
}

export async function canInstallUnknownApps(): Promise<boolean> {
  if (!isNativeCapacitor()) return false;
  try {
    const res = await AppUpdater.canInstallPackages();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function openInstallPermissionSettings(): Promise<void> {
  if (!isNativeCapacitor()) return;
  await AppUpdater.openInstallPermissionSettings();
}

export async function downloadAndInstallApk(
  url: string,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<{ status: 'installing' | 'permission_required' }> {
  let handle: PluginListenerHandle | null = null;
  if (onProgress) {
    handle = await AppUpdater.addListener('downloadProgress', onProgress);
  }
  try {
    return await AppUpdater.downloadAndInstall({ url });
  } finally {
    if (handle) {
      await handle.remove();
    }
  }
}

export async function installDownloadedApk(): Promise<{
  status: 'installing' | 'permission_required' | 'missing';
}> {
  return AppUpdater.installDownloaded();
}

export async function cleanupCachedUpdates(): Promise<void> {
  if (!isNativeCapacitor()) return;
  try {
    await AppUpdater.cleanupUpdates();
  } catch {
    // Ignore cleanup errors
  }
}
