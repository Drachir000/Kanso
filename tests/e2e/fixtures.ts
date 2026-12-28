import { test as base, expect } from '@playwright/test';

/**
 * Every test runs offline (only the local server is reachable, and only for its own files) and fails
 * on any console error, console warning or uncaught exception.
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context, page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
      page.on('console', (message) => {
        if (['error', 'warning'].includes(message.type())) {
          problems.push(`${message.type()}: ${message.text()}`);
        }
      });
      await context.route(
        // The local server would pass a relayed request on to the web.
        (url) => url.hostname !== '127.0.0.1' || url.pathname.startsWith('/relay/'),
        (route) => {
          problems.push(`network: ${route.request().url()}`);
          return route.abort();
        },
      );
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Trace settings for tests that render a book. Traces normally inject a script into every frame
 * to record the page, and the sandbox that keeps book scripts from running blocks that too,
 * with a console error per chapter.
 */
export const BOOK_TRACE = { mode: 'retain-on-failure', snapshots: false } as const;

export { expect };
