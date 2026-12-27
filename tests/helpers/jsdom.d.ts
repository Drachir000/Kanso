/** jsdom ships no types. This covers the part that `dom-parsing.ts` uses. */
declare module 'jsdom' {
  export class JSDOM {
    constructor(html: string, options?: { url?: string });
    readonly window: Pick<
      typeof globalThis,
      'DOMParser' | 'HTMLElement' | 'NodeFilter' | 'customElements'
    >;
  }
}
