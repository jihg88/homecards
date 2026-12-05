import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.homecards.app',
  appName: 'HomeCards',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    // 允许页面(https://localhost)访问本机 Syncthing 的 http://127.0.0.1:8384
    allowMixedContent: true,
  },
}

export default config
