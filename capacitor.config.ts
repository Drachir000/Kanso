import type { CapacitorConfig } from '@capacitor/cli';

// Set only by `./kanso phone`. It ends up in a git-ignored file under android/, never in this one.
const liveReloadUrl = process.env.KANSO_LIVE_RELOAD_URL;

const config: CapacitorConfig = {
  appId: 'app.kanso.reader',
  appName: 'Kanso',
  webDir: 'dist',
  // Otherwise debug builds write every message to a plugin into the log of the phone, together with
  // the key of a translation service. The console stays available through chrome://inspect.
  loggingBehavior: 'none',
  plugins: {
    SystemBars: {
      insetsHandling: 'native',
      // Matches the viewport tag in index.html. Avoids a layout jump while the page loads.
      initialViewportFitValueHint: 'cover',
    },
  },
  android: {
    // Keeps books from loading anything over HTTP. See res/xml/network_security_config.xml.
    allowMixedContent: false,
  },
  ...(liveReloadUrl && { server: { url: liveReloadUrl } }),
};

export default config;
