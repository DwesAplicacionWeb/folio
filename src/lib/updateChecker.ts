import { CapacitorHttp } from '@capacitor/core';
import { isNativeCapacitor } from './apiBase.ts';

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0';

export const GITHUB_REPO = 'DwesAplicacionWeb/folio';

const CACHE_KEY = 'folio_update_cache_v1';
const DISMISSED_KEY = 'folio_update_dismissed_v1';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export type UpdateStatus = 'update_available' | 'up_to_date' | 'error';

export interface UpdateCheckResult {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion?: string;
  releaseTitle?: string;
  releaseUrl?: string;
  apkDownloadUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  checkedAt: string;
  error?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
  }>;
}

function parseSemverParts(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0];
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2] ?? '0', 10),
    Number.parseInt(match[3] ?? '0', 10),
  ];
}

/**
 * Compares two semver strings (with optional leading "v").
 * Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal or unparseable.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function normalizeVersionTag(tag: string): string {
  return tag.trim().replace(/^v/i, '');
}

async function getEffectiveCurrentVersion(): Promise<string> {
  if (!isNativeCapacitor()) return APP_VERSION;
  try {
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    if (info?.version && compareSemver(info.version, APP_VERSION) > 0) {
      return normalizeVersionTag(info.version);
    }
  } catch {
    // Fallback to build-time APP_VERSION
  }
  return APP_VERSION;
}

function readCachedResult(currentVersion: string): UpdateCheckResult | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UpdateCheckResult;
    if (!parsed?.checkedAt) return null;
    const age = Date.now() - new Date(parsed.checkedAt).getTime();
    if (age >= 0 && age < CACHE_TTL_MS && parsed.currentVersion === currentVersion) {
      if (
        parsed.status === 'update_available' &&
        (!parsed.latestVersion || compareSemver(parsed.latestVersion, currentVersion) <= 0)
      ) {
        return null;
      }
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedResult(result: UpdateCheckResult): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(result));
  } catch {
    // ignore storage errors
  }
}

export function isVersionDismissed(version?: string): boolean {
  if (!version) return false;
  try {
    return localStorage.getItem(DISMISSED_KEY) === normalizeVersionTag(version);
  } catch {
    return false;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, normalizeVersionTag(version));
  } catch {
    // ignore
  }
}

export async function checkForGitHubUpdate(force = false): Promise<UpdateCheckResult> {
  const currentVersion = await getEffectiveCurrentVersion();
  if (!force) {
    const cached = readCachedResult(currentVersion);
    if (cached) return cached;
  }

  const url = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const checkedAt = new Date().toISOString();

  try {
    let data: GitHubReleaseResponse;

    if (isNativeCapacitor()) {
      const res = await CapacitorHttp.get({
        url,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Folio/${currentVersion}`,
        },
        connectTimeout: 8000,
        readTimeout: 8000,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`GitHub HTTP ${res.status}`);
      }
      data = (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as GitHubReleaseResponse;
    } else {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/vnd.github+json',
        },
      });
      if (!res.ok) {
        throw new Error(`GitHub HTTP ${res.status}`);
      }
      data = (await res.json()) as GitHubReleaseResponse;
    }

    const latestTag = data.tag_name ?? '';
    const latestVersion = normalizeVersionTag(latestTag);
    if (!latestVersion) {
      throw new Error('No se encontró ninguna release publicada.');
    }

    const apkAsset = (data.assets ?? []).find(
      (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url,
    );

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const result: UpdateCheckResult = {
      status: hasUpdate ? 'update_available' : 'up_to_date',
      currentVersion,
      latestVersion,
      releaseTitle: data.name ?? `Folio v${latestVersion}`,
      releaseUrl: data.html_url ?? `https://github.com/${GITHUB_REPO}/releases/latest`,
      apkDownloadUrl: apkAsset?.browser_download_url,
      releaseNotes: data.body?.trim() || undefined,
      publishedAt: data.published_at,
      checkedAt,
    };

    saveCachedResult(result);
    return result;
  } catch (err) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      error: err instanceof Error ? err.message : 'No se pudo comprobar actualizaciones.',
    };
  }
}
