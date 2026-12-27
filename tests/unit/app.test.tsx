// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { DatabaseOpenError } from '@/adapters/database/types';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import type * as AppStartup from '@/services/app-startup';
import type * as LibraryService from '@/services/library-service';

const startApp = vi.hoisted(() => vi.fn<typeof AppStartup.startApp>());
vi.mock('@/services/app-startup', async (importOriginal) => ({
  ...(await importOriginal<typeof AppStartup>()),
  startApp,
}));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  listBooks: () => Promise.resolve([]),
}));

beforeEach(() => {
  window.history.replaceState(null, '', '#/');
  delete document.documentElement.dataset.theme;
});

describe('App', () => {
  it('shows the library and applies the saved theme', async () => {
    startApp.mockResolvedValue({
      settings: { ...DEFAULT_APP_SETTINGS, theme: 'sepia' },
      savesData: true,
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });
    await screen.findByText('Your library is empty');
    expect(document.documentElement.dataset.theme).toBe('sepia');

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Warm Sepia' }).checked).toBe(true);
  });

  it.each([
    [new DatabaseOpenError('in-use', 'x'), 'Kanso is open in another tab'],
    [new DatabaseOpenError('newer-version', 'x'), 'This library needs a newer Kanso'],
    [new Error('disk I/O error'), 'Kanso couldn’t open your library'],
  ])('explains the startup failure "%s"', async (error, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    startApp.mockRejectedValue(error);
    render(<App />);
    await screen.findByRole('heading', { name: title });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    // An empty library here would look like data loss.
    expect(screen.queryByText('Your library is empty')).toBeNull();
  });
});
