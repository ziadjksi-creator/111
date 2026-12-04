import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.safha.reader',
  appName: 'Safha',
  webDir: 'dist',
  android: { allowMixedContent: false },
};

export default config;
