import type { CapacitorConfig } from '@capacitor/cli';

// Set only by `./kanso phone`. It ends up in a git-ignored file under android/, never in this one.
const liveReloadUrl = process.env.KANSO_LIVE_RELOAD_URL;

const config: CapacitorConfig = {
  appId: 'app.kanso.reader',
  appName: 'Kanso',
  webDir: 'dist',
  plugins: {
    SystemBars: {
      insetsHandling: 'native',
      // Matches the viewport tag in index.html. Avoids a layout jump while the page loads.
      initialViewportFitValueHint: 'cover',
    },
  },
  android: {
    // Loopback is allowed separately in res/xml/network_security_config.xml.
    allowMixedContent: false,
  },
  ...(liveReloadUrl && { server: { url: liveReloadUrl } }),
};

export default config;
