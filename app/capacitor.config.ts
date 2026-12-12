import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.jukpo.app",
  appName: "jukpo",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
