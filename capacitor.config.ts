import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.patrimonio.app',
  appName: 'Folio',
  webDir: 'dist',
  android: {
    backgroundColor: '#0B0F17',
    allowMixedContent: true,
  },
  plugins: {
    // Keep global fetch/XHR patching OFF so Firebase Firestore WebChannel streaming works.
    // Market API calls (nativeMarketClient.ts) and updater (updateChecker.ts) invoke CapacitorHttp directly.
    CapacitorHttp: {
      enabled: false,
    },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: '#0B0F17',
      style: 'DARK',
    },
  },
};

export default config;
