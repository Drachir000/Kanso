import { afterEach, vi } from 'vitest';

// Unit tests never touch the network. Tests that need a response stub fetch themselves.
vi.stubGlobal('fetch', () => Promise.reject(new Error('Network access is disabled in tests')));

afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
});
