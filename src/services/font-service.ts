import atkinsonItalic from '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css?inline';
import atkinson from '@fontsource-variable/atkinson-hyperlegible-next/wght.css?inline';
import literataItalic from '@fontsource-variable/literata/wght-italic.css?inline';
import literata from '@fontsource-variable/literata/wght.css?inline';
import sourceSerifItalic from '@fontsource-variable/source-serif-4/wght-italic.css?inline';
import sourceSerif from '@fontsource-variable/source-serif-4/wght.css?inline';
import { getAdapters } from '@/adapters';
import { inspectFont } from '@/core/font-file';
import { customFontValue, fontNameFromFile, type CustomFont } from '@/core/fonts';
import { buildFontFaceCss } from '@/core/reader-css';
import type { AppSettings } from '@/core/types';
import { PRESET_PROFILES, presetKey, PUBLISHER_FONT } from '@/core/typography';
import { sha256 } from './file-hash';
import { saveSetting } from './settings-service';

/** `invalid` files are not a usable font, and `not-saved` means that storing it failed. */
export type FontImportResult =
  | { status: 'imported'; font: CustomFont; customFonts: readonly CustomFont[] }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: 'invalid' | 'not-saved' };

/** Enough to tell fonts apart, and short enough for file names. */
const ID_LENGTH = 32;

/**
 * Lets the reader pick a font and stores a copy. Must be called from a user gesture. Importing the
 * same font again changes nothing.
 */
export async function importFont(existing: readonly CustomFont[]): Promise<FontImportResult> {
  const { fileSystem } = getAdapters();
  const file = await fileSystem.pickFontFile();
  if (!file) return { status: 'cancelled' };

  const info = inspectFont(file.bytes);
  if (!info || !(await canBeShown(file.bytes))) return { status: 'failed', reason: 'invalid' };

  try {
    const id = (await sha256(file.bytes)).slice(0, ID_LENGTH);
    const known = existing.find((font) => font.id === id);
    if (known) return { status: 'imported', font: known, customFonts: existing };

    // The file comes first and the list last, so a listed font always has its file.
    const filePath = await fileSystem.writeAppFile(`fonts/${id}.${info.format}`, file.bytes);
    const font: CustomFont = {
      id,
      displayName: fontNameFromFile(file.name),
      filePath,
      ...info,
      addedAt: Date.now(),
    };
    const customFonts = [...existing, font];
    try {
      await saveSetting('customFonts', customFonts);
    } catch (error) {
      await deleteFile(font);
      throw error;
    }
    return { status: 'imported', font, customFonts };
  } catch (error) {
    console.error(`Could not add the font "${file.name}"`, error);
    return { status: 'failed', reason: 'not-saved' };
  }
}

/** Browsers check fonts thoroughly and refuse damaged ones, which nothing else here would notice. */
async function canBeShown(bytes: Uint8Array): Promise<boolean> {
  if (typeof FontFace === 'undefined') return true;
  try {
    await new FontFace('kanso-check', bytes as Uint8Array<ArrayBuffer>).load();
    return true;
  } catch {
    return false;
  }
}

/** Removes a font. Presets that use it go back to the publisher's fonts. Returns what changed. */
export async function deleteFont(
  font: CustomFont,
  settings: AppSettings,
): Promise<Partial<AppSettings>> {
  const changes: Partial<AppSettings> = {
    customFonts: settings.customFonts.filter(({ id }) => id !== font.id),
  };
  for (const profile of PRESET_PROFILES) {
    if (profile === 'comic') continue;
    const key = presetKey(profile);
    if (settings[key].fontFamily !== customFontValue(font)) continue;
    changes[key] = { ...settings[key], fontFamily: PUBLISHER_FONT };
  }

  await getAdapters().database.transaction(async () => {
    for (const key of Object.keys(changes) as (keyof AppSettings)[]) {
      const value = changes[key];
      if (value !== undefined) await saveSetting(key, value);
    }
  });
  await deleteFile(font);
  return changes;
}

/** A file that stays behind wastes some space but breaks nothing. */
async function deleteFile({ filePath }: CustomFont): Promise<void> {
  await getAdapters()
    .fileSystem.deleteAppFile(filePath)
    .catch((error: unknown) => console.error(`Could not delete ${filePath}`, error));
}

const FONT_TYPES = { ttf: 'font/ttf', otf: 'font/otf', woff2: 'font/woff2' } as const;

/**
 * Makes all fonts available as `@font-face` rules, for as long as a book is open. Owns the object
 * URLs of the imported ones, which `close()` frees.
 */
export class FontLoader {
  private readonly urls = new Map<string, Promise<string | null>>();

  /** Rules for the bundled fonts and `fonts`. Browsers load a font only when some text uses it. */
  async load(fonts: readonly CustomFont[]): Promise<string> {
    for (const id of this.urls.keys()) {
      if (!fonts.some((font) => font.id === id)) this.free(id);
    }
    const rules = await Promise.all(
      fonts.map(async (font) => {
        const known = this.urls.get(font.id);
        const loading = known ?? createFontUrl(font);
        if (!known) this.urls.set(font.id, loading);
        const url = await loading;
        return url === null ? '' : buildFontFaceCss(font, url);
      }),
    );
    return [bundledFontFaces(), ...rules].join('\n');
  }

  close(): void {
    for (const id of this.urls.keys()) this.free(id);
  }

  private free(id: string): void {
    const loading = this.urls.get(id);
    this.urls.delete(id);
    void loading?.then((url) => {
      if (url !== null) URL.revokeObjectURL(url);
    });
  }
}

/** Null if the file is gone. The book then falls back to another font instead of not opening. */
async function createFontUrl({ filePath, format }: CustomFont): Promise<string | null> {
  const { fileSystem, nativeHooks } = getAdapters();
  try {
    const kind = nativeHooks.isNativeAndroid() ? 'internal' : 'opfs';
    const bytes = await fileSystem.readFileBytes(filePath, kind);
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: FONT_TYPES[format] });
    return URL.createObjectURL(blob);
  } catch (error) {
    console.error(`Could not load the font ${filePath}`, error);
    return null;
  }
}

function bundledFontFaces(): string {
  return (
    [atkinson, atkinsonItalic, literata, literataItalic, sourceSerif, sourceSerifItalic]
      .join('\n')
      // Chapters have no address of their own that a path could be relative to.
      .replace(/url\((["']?)\/(?!\/)/g, `url($1${location.origin}/`)
      // Showing another font first would move the text twice.
      .replaceAll('font-display: swap', 'font-display: block')
      .replaceAll('font-display:swap', 'font-display:block')
  );
}
