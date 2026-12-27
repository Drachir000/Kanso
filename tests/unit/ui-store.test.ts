// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageFile } from '@/core/image-file';
import { useUiStore } from '@/store/ui-store';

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
