import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { isNativeCapacitor } from './lib/apiBase.ts';
import './index.css';
import App from './App.tsx';

// On Android APK, assets are bundled locally inside the APK.
// Registering a PWA Service Worker inside Capacitor WebView causes stale cached bundles
// from the previous APK to flash briefly after updates (e.g. showing an outdated update popup).
if (isNativeCapacitor()) {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const reg of regs) void reg.unregister();
    });
  }
  if ('caches' in window) {
    void caches.keys().then((keys) => {
      for (const k of keys) {
        if (/workbox|precache/i.test(k)) void caches.delete(k);
      }
    });
  }
} else {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
