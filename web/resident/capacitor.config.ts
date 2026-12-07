import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'cn.hys.community',
  appName: '汉阳澍社区',
  webDir: 'native-dist',
  server: {
    hostname: 'hys-resident.localhost',
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
};

export default config;
