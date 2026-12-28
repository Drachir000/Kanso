import { Directory } from '@capacitor/filesystem';
import { normalizeAppPath } from '@/core/app-path';

const APP_FOLDER = 'app-files';

/** Where Android keeps a file of the app. */
export const appFileLocation = (path: string) => ({
  path: `${APP_FOLDER}/${normalizeAppPath(path)}`,
  directory: Directory.Data,
});
