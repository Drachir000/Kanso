// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import type * as LibraryService from '@/services/library-service';
import { useLibraryStore } from '@/store/library-store';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

const mocks = vi.hoisted(() => ({
  deleteBook: vi.fn<(id: string) => Promise<void>>(),
  saveSetting: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  deleteBook: mocks.deleteBook,
  listBooks: () => Promise.resolve([]),
}));
vi.mock('@/services/series-service', () => ({ listSeries: () => Promise.resolve([]) }));
vi.mock('@/services/shelf-service', () => ({ listShelves: () => Promise.resolve([]) }));
vi.mock('@/services/settings-service', () => ({ saveSetting: mocks.saveSetting }));

const comic = { id: 'c', format: 'cbz', title: 'Tide' } as LibraryService.LibraryBook;
const modes = () => useSettingsStore.getState().comicReadingModes;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteBook.mockResolvedValue();
  useSettingsStore.getState().hydrate({
    ...DEFAULT_APP_SETTINGS,
    comicReadingModes: { c: 'webtoon', other: 'comic-ltr' },
  });
});

describe('removing a comic', () => {
  it('forgets its reading mode, and no other one', async () => {
    await useLibraryStore.getState().removeBook(comic);
    expect(mocks.deleteBook).toHaveBeenCalledWith('c');
    expect(modes()).toEqual({ other: 'comic-ltr' });
    expect(mocks.saveSetting).toHaveBeenCalledExactlyOnceWith('comicReadingModes', {
      other: 'comic-ltr',
    });
  });

  it('writes no setting for a book without a mode of its own', async () => {
    await useLibraryStore.getState().removeBook({ ...comic, id: 'ebook' });
    expect(mocks.saveSetting).not.toHaveBeenCalled();
  });

  it('keeps the mode if the comic could not be removed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.deleteBook.mockRejectedValue(new Error('disk'));
    await useLibraryStore.getState().removeBook(comic);
    expect(modes()).toEqual({ c: 'webtoon', other: 'comic-ltr' });
    expect(useUiStore.getState().toast).toMatchObject({
      message: 'Couldn’t remove “Tide”. Try again.',
    });
  });
});
