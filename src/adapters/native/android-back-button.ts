import { App } from '@capacitor/app';

/**
 * Android Back steps through the in-app history and leaves the app from the first page.
 * Without a listener, the plugin swallows Back there and the app cannot be left.
 */
export async function installBackButtonHandler(): Promise<void> {
  await App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  });
}
