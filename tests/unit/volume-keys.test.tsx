// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useVolumeKeys } from '@/components/reader/use-reader-page';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { useSettingsStore } from '@/store/settings-store';

const device = vi.hoisted(() => ({
  keys: new Set<(direction: 'up' | 'down') => void>(),
  hidden: new Set<() => void>(),
  shown: new Set<() => void>(),
}));
vi.mock('@/services/system-service', () => {
  const listenTo =
    <T,>(listeners: Set<T>) =>
    (listener: T) => {
      listeners.add(listener);
      return Promise.resolve(() => void listeners.delete(listener));
    };
  return {
    onVolumeKey: listenTo(device.keys),
    onAppHidden: listenTo(device.hidden),
    onAppShown: listenTo(device.shown),
  };
});
vi.mock('@/services/settings-service', () => ({ saveSetting: () => Promise.resolve() }));
vi.mock('@/services/font-service', () => ({}));

const onStep = vi.fn();

function Reader({ isPossible = true }: { isPossible?: boolean }) {
  useVolumeKeys(isPossible, onStep);
  return <input type="text" />;
}

const settle = () => act(() => Promise.resolve());
/** Whether Android would report the keys instead of changing the volume. */
const isListening = () => device.keys.size > 0;
const press = (direction: 'up' | 'down') => device.keys.forEach((listener) => listener(direction));

beforeEach(() => {
  onStep.mockClear();
  const volumeKeys = { enabled: true, inverted: false };
  useSettingsStore.getState().hydrate({ ...DEFAULT_APP_SETTINGS, volumeKeys });
});
afterEach(cleanup);

it('turn pages, and leave the volume alone only while a book is open', async () => {
  const { unmount } = render(<Reader />);
  await settle();
  press('down');
  press('up');
  expect(onStep.mock.calls).toEqual([['forward'], ['back']]);
  unmount();
  await settle();
  expect(isListening()).toBe(false);
  expect([device.hidden.size, device.shown.size]).toEqual([0, 0]);
});

it('do nothing unless the reader has turned them on', async () => {
  useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS);
  render(<Reader />);
  await settle();
  expect(isListening()).toBe(false);
});

it('can be the other way round', async () => {
  render(<Reader />);
  await act(() =>
    useSettingsStore.getState().change('volumeKeys', { enabled: true, inverted: true }),
  );
  expect(device.keys.size).toBe(1);
  press('down');
  press('up');
  expect(onStep.mock.calls).toEqual([['back'], ['forward']]);
});

it('change the volume while a dialog covers the page', async () => {
  const { rerender } = render(<Reader />);
  await settle();
  rerender(<Reader isPossible={false} />);
  await settle();
  expect(isListening()).toBe(false);
  rerender(<Reader />);
  await settle();
  expect(isListening()).toBe(true);
});

it('change the volume while somebody is typing, or while the app is away', async () => {
  render(<Reader />);
  await settle();
  act(() => screen.getByRole('textbox').focus());
  await settle();
  expect(isListening()).toBe(false);
  act(() => screen.getByRole('textbox').blur());
  await settle();
  expect(isListening()).toBe(true);

  act(() => device.hidden.forEach((listener) => listener()));
  await settle();
  expect(isListening()).toBe(false);
  act(() => device.shown.forEach((listener) => listener()));
  await settle();
  expect(isListening()).toBe(true);
});
