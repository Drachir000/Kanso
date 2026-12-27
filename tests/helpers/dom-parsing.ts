import { JSDOM } from 'jsdom';

/**
 * Gives Node the few browser classes that parsing an ebook needs. The complete jsdom test
 * environment does not work here: its `Blob` cannot hold the native blobs that unpacking creates.
 */
export function installDomParsing(): void {
  const { window } = new JSDOM('', { url: 'http://127.0.0.1' });
  const { DOMParser, HTMLElement, NodeFilter, customElements } = window;
  Object.assign(globalThis, { DOMParser, HTMLElement, NodeFilter, customElements });
}
