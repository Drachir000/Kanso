import type { PickedFile } from './types';

export const BOOK_ACCEPT = '.epub,.cbz,.cbr,.cb7,.mobi,.azw3,.fb2';
export const FONT_ACCEPT = '.ttf,.otf,.woff2';

/**
 * Opens the system file picker through a temporary `<input type="file">`, which works in every
 * browser and in the Android WebView. Must be called from a user gesture.
 */
export async function pickFiles(options: {
  accept?: string;
  multiple: boolean;
}): Promise<PickedFile[]> {
  const files = await openPicker(options);
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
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
