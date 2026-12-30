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
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: '#0B0F17',
      style: 'DARK',
    },
  },
};

export default config;
