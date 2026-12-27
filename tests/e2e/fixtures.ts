import { test as base, expect } from '@playwright/test';

/**
 * Every test runs offline (only the local server is reachable) and fails on any console error,
 * console warning or uncaught exception.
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
        (url) => url.hostname !== '127.0.0.1',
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

export { expect };
