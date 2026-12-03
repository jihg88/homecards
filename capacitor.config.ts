import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.homecards.app',
  appName: 'HomeCards',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
}

export default config
