import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.adlix.mobile",
  appName: "Adlix",
  webDir: "../../out",
  server: {
    androidScheme: "https",
  },
  plugins: {
    App: {
      // Configure intent-filter for adlix://auth/callback in android/app/src/main/AndroidManifest.xml
    },
  },
};

export default config;
