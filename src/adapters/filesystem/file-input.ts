import type { PickedBookFile, PickedFile } from './types';

export const BOOK_ACCEPT = '.epub,.cbz,.cbr,.cb7,.mobi,.azw3,.fb2';
export const FONT_ACCEPT = '.ttf,.otf,.woff2';
export const BACKUP_ACCEPT = '.json,application/json';
export const DICTIONARY_ACCEPT = '.db,.sqlite,.sqlite3';

/**
 * Opens the system file picker through a temporary `<input type="file">`, which works in every
 * browser and in the Android WebView. Must be called from a user gesture.
 */
export async function pickFiles(options: {
  accept?: string;
  multiple: boolean;
}): Promise<PickedBookFile[]> {
  const files = await openPicker(options);
  return files.map((file) => ({
    name: file.name,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}

/** Like `pickFiles()`, for one small file that is needed right away. */
export async function pickFile(options: { accept?: string }): Promise<PickedFile | null> {
  const [file] = await pickFiles({ ...options, multiple: false });
  return file ? { name: file.name, bytes: await file.read() } : null;
}

function openPicker(options: { accept?: string; multiple: boolean }): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = options.multiple;
    if (options.accept) input.accept = options.accept;
    input.hidden = true;

    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish([]));

    // Some browsers drop events of inputs that are not part of the document.
    document.body.append(input);
    input.click();
  });
}
