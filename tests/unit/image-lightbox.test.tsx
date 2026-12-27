// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageLightbox } from '@/components/lightbox/ImageLightbox';
import type { ImageFile } from '@/core/image-file';
import { useUiStore } from '@/store/ui-store';
import { PLATE } from '../fixtures/images';

const native = vi.hoisted(() => ({
  exportImageLossless:
    vi.fn<
      (image: {
        bytes: Uint8Array;
        filename: string;
        mimeType: string;
      }) => Promise<{ savedPath: string }>
    >(),
}));
vi.mock('@/adapters', () => ({ getAdapters: () => ({ nativeHooks: native }) }));

const IMAGE: ImageFile = {
  bytes: PLATE.bytes,
  filename: PLATE.name,
  mimeType: 'image/png',
  width: PLATE.width,
  height: PLATE.height,
};

const urls = new Set<string>();

/** Gestures need a real browser. These tests use the viewer like a screen reader does. */
beforeEach(() => {
  urls.clear();
  native.exportImageLossless.mockReset();
  useUiStore.setState({ toast: null });
  let count = 0;
  URL.createObjectURL = () => {
    const url = `blob:test-${++count}`;
    urls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => urls.delete(url);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  // jsdom does not implement dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

const show = (onClose = vi.fn()) => ({
  onClose,
  ...render(
    <StrictMode>
      <ImageLightbox image={IMAGE} onClose={onClose} />
    </StrictMode>,
  ),
});

const isShown = () =>
  screen.getByRole('button', { name: 'Image controls' }).getAttribute('aria-expanded') === 'true';
const toggle = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Image controls' }), { detail: 0 });

describe('ImageLightbox', () => {
  it('shows nothing but the image until the controls are asked for', () => {
    show();
    const toolbar = screen.getByText('480 × 720', { exact: false }).closest('.absolute');
    expect(isShown()).toBe(false);
    expect(toolbar?.classList.contains('invisible')).toBe(true);
    toggle();
    expect(isShown()).toBe(true);
    expect(toolbar?.classList.contains('invisible')).toBe(false);
    toggle();
    expect(isShown()).toBe(false);
  });

  it('describes the image', () => {
    show();
    const size = (PLATE.bytes.length / 1000).toFixed(PLATE.bytes.length < 9950 ? 1 : 0);
    expect(screen.getByText(`480 × 720 · PNG · ${size} KB`)).toBeTruthy();
  });

  it('frees the image when it is closed, and holds it only once before', () => {
    const { unmount } = show();
    expect(urls.size).toBe(1);
    unmount();
    expect(urls.size).toBe(0);
  });

  it('exports the original bytes and says where they are', async () => {
    native.exportImageLossless.mockResolvedValue({ savedPath: 'Pictures/Kanso/plate-01 (1).png' });
    show();
    toggle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lossless Export' }));
      await Promise.resolve();
    });
    const [exported] = native.exportImageLossless.mock.calls[0] ?? [];
    expect(exported?.bytes).toBe(PLATE.bytes);
    expect(exported).toMatchObject({ filename: PLATE.name, mimeType: 'image/png' });
    expect(await screen.findByText('Saved as Pictures/Kanso/plate-01 (1).png')).toBeTruthy();
  });

  it('cannot export twice at the same time, and can try again after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail!: (error: Error) => void;
    native.exportImageLossless.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    show();
    toggle();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Lossless Export' });
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    await act(async () => {
      fail(new Error('no space left'));
      await Promise.resolve();
    });
    expect(await screen.findByText('Couldn’t save the image.')).toBeTruthy();
    expect(button.disabled).toBe(false);
  });

  it('closes with its button', () => {
    const { onClose } = show();
    toggle();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
