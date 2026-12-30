import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'patrimonio_api_base_url_v1';

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getApiBaseUrl(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && saved.trim()) return normalizeBase(saved);
    }
  } catch {
    // ignore
  }
  const envUrl = import.meta.env?.VITE_API_BASE_URL as string | undefined;
  return envUrl ? normalizeBase(envUrl) : '';
}

export function setApiBaseUrl(url: string): void {
  const cleaned = normalizeBase(url);
  if (!cleaned) {
    localStorage.removeItem(STORAGE_KEY);
  } else {
    localStorage.setItem(STORAGE_KEY, cleaned);
  }
}

export function clearApiBaseUrl(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}
