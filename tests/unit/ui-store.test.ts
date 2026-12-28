// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageFile } from '@/core/image-file';
import type { ReturnSpot } from '@/core/navigation-history';
import { useUiStore, type Route } from '@/store/ui-store';

const IMAGE: ImageFile = { bytes: new Uint8Array(3), filename: 'a.png', mimeType: 'image/png' };
const ui = () => useUiStore.getState();

/** jsdom changes the history later, like a browser. */
async function travel(move: () => void): Promise<void> {
  const arrived = new Promise((resolve) => {
    window.addEventListener('popstate', resolve, { once: true });
  });
  move();
  await arrived;
}

beforeEach(() => {
  window.history.pushState(null, '', '#/read/b');
  useUiStore.setState({
    route: { page: 'reader', bookId: 'b' },
    panel: null,
    lightbox: null,
    toast: null,
    returnStack: [],
    arrival: null,
  });
});

describe('the image viewer', () => {
  it('closes with Back and stays in the book', async () => {
    ui().openLightbox(IMAGE);
    expect(ui()).toMatchObject({ panel: { kind: 'lightbox' }, lightbox: IMAGE });
    await travel(() => window.history.back());
    expect(ui()).toMatchObject({
      route: { page: 'reader', bookId: 'b' },
      panel: null,
      lightbox: null,
    });
  });

  it('leaves no entry behind in the history when it is closed in another way', async () => {
    ui().openLightbox(IMAGE);
    await travel(() => ui().closePanel());
    expect(ui().lightbox).toBeNull();
    expect(window.history.state).toBeNull();
  });

  it('never puts the image itself into the history, where it would be copied', () => {
    ui().openLightbox(IMAGE);
    expect(window.history.state).toEqual({ panel: { kind: 'lightbox' } });
  });

  it('does not come back without its image', async () => {
    ui().openLightbox(IMAGE);
    await travel(() => window.history.back());
    await travel(() => window.history.forward());
    expect(ui()).toMatchObject({ panel: null, lightbox: null });

    // After a reload, too.
    vi.resetModules();
    const { useUiStore: reloaded } = await import('@/store/ui-store');
    expect(window.history.state).toEqual({ panel: { kind: 'lightbox' } });
    expect(reloaded.getState()).toMatchObject({ panel: null, lightbox: null });
  });

  it('does not open on top of something else', () => {
    ui().openPanel({ kind: 'toc' });
    ui().openLightbox(IMAGE);
    expect(ui()).toMatchObject({ panel: { kind: 'toc' }, lightbox: null });
  });

  it('starts without a message in front of the image', () => {
    ui().showToast('Something else');
    ui().openLightbox(IMAGE);
    expect(ui().toast).toBeNull();
  });
});

describe('panels', () => {
  const selection = { kind: 'selection' } as const;
  const editor = {
    kind: 'highlight',
    id: 'a',
    anchor: { left: 0, top: 0, right: 9, bottom: 9 },
    startsWithNote: true,
  } as const;

  it('opened right after closing another one stay open', async () => {
    ui().openPanel({ kind: 'toc' });
    await travel(() => {
      ui().closePanel();
      ui().openPanel({ kind: 'notebook' });
    });
    expect(ui().panel).toEqual({ kind: 'notebook' });
    expect(window.history.state).toEqual({ panel: { kind: 'notebook' } });
    await travel(() => window.history.back());
    expect(ui().panel).toBeNull();
    expect(window.location.hash).toBe('#/read/b');
  });

  it('that were closed before they could open do not appear', async () => {
    ui().openPanel({ kind: 'toc' });
    await travel(() => {
      ui().closePanel();
      ui().openPanel({ kind: 'notebook' });
      ui().closePanel();
    });
    expect(ui().panel).toBeNull();
    expect(window.history.state).toBeNull();
  });

  it('that replace each other are closed with one step back', async () => {
    ui().openPanel({ kind: 'toc' });
    const { length } = window.history;
    ui().replacePanel({ kind: 'bookmarks' });
    ui().replacePanel({ kind: 'notebook' });
    expect(ui().panel).toEqual({ kind: 'notebook' });
    expect(window.history.length).toBe(length);
    await travel(() => window.history.back());
    expect(ui()).toMatchObject({ panel: null, route: { page: 'reader', bookId: 'b' } });
  });

  it('take the place of what floats over the page, and of nothing else', async () => {
    ui().openPanel(selection);
    ui().openPanel(editor);
    expect(ui().panel).toEqual(editor);
    ui().openPanel({ kind: 'toc' });
    expect(ui().panel).toEqual({ kind: 'toc' });
    ui().openPanel(editor);
    expect(ui().panel).toEqual({ kind: 'toc' });
    await travel(() => ui().closePanel());
  });

  it('that float over the page do not come back later', async () => {
    ui().openPanel(selection);
    await travel(() => window.history.back());
    await travel(() => window.history.forward());
    expect(ui().panel).toBeNull();
  });

  it('are closed first when the reader leaves the book', async () => {
    window.history.replaceState(null, '', '#/');
    ui().openPage({ page: 'reader', bookId: 'b' });
    ui().openPanel(selection);
    await travel(() => ui().goBack());
    expect(ui().panel).toBeNull();
    await vi.waitFor(() => expect(ui().route).toEqual({ page: 'library' }));
  });
});

describe('messages', () => {
  it('may offer something to do about them', () => {
    const run = vi.fn();
    ui().showToast('Bookmark deleted.', { label: 'Undo', run });
    expect(ui().toast).toMatchObject({ message: 'Bookmark deleted.', action: { label: 'Undo' } });
    ui().showToast('Copied.');
    expect(ui().toast).not.toHaveProperty('action');
  });
});

describe('places to return to', () => {
  const spot = (percent: number) => ({
    bookId: 'b',
    bookTitle: 'B',
    format: 'epub' as const,
    locationCfi: `cfi-${percent}`,
    scrollFraction: percent / 100,
    label: `${percent}%`,
  });

  it('come back in reverse order until they are cleared', () => {
    for (const percent of [10, 40, 40, 70]) ui().pushReturnSpot(spot(percent));
    expect(ui().returnStack).toHaveLength(3);
    expect(ui().popReturnSpot()).toEqual(spot(70));
    expect(ui().popReturnSpot()).toEqual(spot(40));
    ui().clearReturnSpots();
    expect(ui().returnStack).toEqual([]);
    expect(ui().popReturnSpot()).toBeNull();
  });

  it('are forgotten on the way to another page', async () => {
    // Comics and ebooks alike: the books themselves do not have to care.
    ui().openPage({ page: 'reader', bookId: 'c' });
    ui().pushReturnSpot(spot(10));
    await travel(() => ui().goBack());
    expect(ui().returnStack).toEqual([]);

    ui().pushReturnSpot(spot(10));
    ui().openPage({ page: 'settings' });
    expect(ui().returnStack).toEqual([]);

    await travel(() => window.history.back());
    window.history.replaceState(null, '');
    ui().pushReturnSpot(spot(10));
    ui().goBack();
    expect(ui()).toMatchObject({ route: { page: 'library' }, returnStack: [] });
  });

  it('survive closing a panel', async () => {
    ui().pushReturnSpot(spot(10));
    ui().openPanel({ kind: 'search' });
    await travel(() => window.history.back());
    expect(ui().returnStack).toHaveLength(1);
  });
});

describe('a place in another book', () => {
  const target = { chapterIndex: 1, charOffset: 20, length: 7 };

  it('takes the place of the open one, so that Back still leads to the library', async () => {
    window.history.replaceState(null, '', '#/');
    ui().openPage({ page: 'reader', bookId: 'b' });
    const { length } = window.history;
    ui().openPanel({ kind: 'first-mention' });
    ui().openBookAt('earlier', target);
    // The panel has to leave the history first.
    expect(ui().route).toEqual({ page: 'reader', bookId: 'b' });
    await vi.waitFor(() => expect(ui().route).toEqual({ page: 'reader', bookId: 'earlier' }));
    expect(ui()).toMatchObject({ panel: null, arrival: { bookId: 'earlier', target } });
    expect(window.location.hash).toBe('#/read/earlier');
    expect(window.history.length).toBe(length + 1);

    await travel(() => ui().goBack());
    expect(ui()).toMatchObject({ route: { page: 'library' }, arrival: null });
  });

  it('is only used once', () => {
    ui().openBookAt('earlier', target);
    ui().finishArrival('b');
    expect(ui().arrival).not.toBeNull();
    ui().finishArrival('earlier');
    expect(ui().arrival).toBeNull();
  });
});

describe('the main navigation', () => {
  it('leads from the servers to the library, however often somebody changes', async () => {
    window.history.replaceState(null, '', '#/');
    useUiStore.setState({ route: { page: 'library' } });
    ui().openSection({ page: 'jellyfin' });
    expect(window.location.hash).toBe('#/jellyfin');
    ui().openSection({ page: 'settings' });
    ui().openSection({ page: 'jellyfin' });
    expect(ui().route).toEqual({ page: 'jellyfin' });
    await travel(() => window.history.back());
    expect(ui().route).toEqual({ page: 'library' });
  });

  const route = () => ui().route;
  const books = { page: 'reader', bookId: 'b' } as const;
  const folders = ['Books', 'Manga', 'Tide'].map((label) => ({ label, path: `/${label}` }));
  const trail = (length: number) => folders.slice(0, length);

  /** The app was opened with the library, or with another address. */
  const startAt = (hash: string, start: Route = { page: 'library' }) => {
    window.history.replaceState(null, '', hash);
    useUiStore.setState({ route: start });
  };

  it('always leads back to the library with one step', async () => {
    startAt('#/');
    ui().openSection({ page: 'settings' });
    expect(route()).toEqual({ page: 'settings' });
    const { length } = window.history;
    ui().openSection({ page: 'explorer', trail: [] });
    ui().openSection({ page: 'settings' });
    ui().openSection({ page: 'explorer', trail: [] });
    expect(window.history.length).toBe(length);
    expect(window.location.hash).toBe('#/explorer');
    await travel(() => window.history.back());
    expect(route()).toEqual({ page: 'library' });
    expect(window.history.state).toBeNull();
  });

  it('puts the library below a section that was opened directly', async () => {
    startAt('#/settings', { page: 'settings' });
    ui().openSection({ page: 'explorer', trail: [] });
    await travel(() => window.history.back());
    expect(route()).toEqual({ page: 'library' });
  });

  it('changes between the lists of the library without a trace', async () => {
    startAt('#/');
    const { length } = window.history;
    ui().openSection({ page: 'series' });
    ui().openSection({ page: 'shelves' });
    ui().openSection({ page: 'series' });
    expect(route()).toEqual({ page: 'series' });
    expect(window.history.length).toBe(length);

    // A series is a step of its own, and leads back to the list it was opened from.
    ui().openPage({ page: 'series', seriesId: 's' });
    expect(window.location.hash).toBe('#/series/s');
    await travel(() => ui().goBack());
    expect(route()).toEqual({ page: 'series' });

    // So does another section. Choosing the library there shows all books again.
    ui().openSection({ page: 'settings' });
    await travel(() => ui().openSection({ page: 'library' }));
    expect(route()).toEqual({ page: 'series' });
    ui().openSection({ page: 'library' });
    expect(route()).toEqual({ page: 'library' });
  });

  it('leaves everything that was opened inside of a section', async () => {
    startAt('#/');
    ui().openSection({ page: 'explorer', trail: [] });
    for (const depth of [1, 2, 3]) ui().openPage({ page: 'explorer', trail: trail(depth) });
    await travel(() => ui().openSection({ page: 'settings' }));
    expect(route()).toEqual({ page: 'settings' });
    await travel(() => window.history.back());
    expect(route()).toEqual({ page: 'library' });
  });

  it('goes back through folders one by one, or right to one of them', async () => {
    startAt('#/');
    ui().openSection({ page: 'explorer', trail: [] });
    for (const depth of [1, 2, 3]) ui().openPage({ page: 'explorer', trail: trail(depth) });
    await travel(() => window.history.back());
    expect(route()).toEqual({ page: 'explorer', trail: trail(2) });
    await travel(() => ui().openCrumb(1));
    expect(route()).toEqual({ page: 'explorer', trail: trail(1) });
    // A folder that is watched opens without those above it.
    await travel(() => ui().openCrumb(0));
    ui().openPage({ page: 'explorer', trail: trail(3) });
    await travel(() => ui().openCrumb(2));
    expect(route()).toEqual({ page: 'explorer', trail: trail(2) });
  });

  it('closes what covers the page first', async () => {
    startAt('#/');
    ui().openPage({ page: 'series', seriesId: 's' });
    ui().openPanel({ kind: 'merge-series', seriesId: 's' });
    ui().goBack();
    expect(ui().panel).toBeNull();
    await vi.waitFor(() => expect(route()).toEqual({ page: 'library' }));

    ui().openPage({ page: 'series', seriesId: 's' });
    ui().openPanel({ kind: 'rename-series', seriesId: 's' });
    ui().closePanel();
    ui().goBack();
    await vi.waitFor(() => expect(route()).toEqual({ page: 'library' }));
    expect(window.history.state).toBeNull();
  });

  it('finds its way without a history', () => {
    startAt('#/series/s', { page: 'series', seriesId: 's' });
    ui().goBack();
    expect(route()).toEqual({ page: 'series' });
    ui().goBack();
    expect(route()).toEqual({ page: 'library' });
  });

  it('opens a book on top of the page, and in the place of another book', async () => {
    startAt('#/');
    ui().openSection({ page: 'explorer', trail: [] });
    ui().openBookAt('b', null);
    expect(ui()).toMatchObject({ route: books, arrival: null });
    const { length } = window.history;
    ui().pushReturnSpot({ bookId: 'b' } as ReturnSpot);
    ui().openBookAt('c', null);
    expect(ui()).toMatchObject({ route: { page: 'reader', bookId: 'c' }, returnStack: [] });
    expect(window.history.length).toBe(length);
    await travel(() => ui().goBack());
    expect(route()).toEqual({ page: 'explorer', trail: [] });
  });
});
