import { describe, expect, it } from 'vitest';
import { adaptPublisherCss, adaptPublisherMarkup } from '@/core/publisher-css';

describe('the style sheet of a book', () => {
  it.each([
    ['p{font-size:16px}', 'p{font-size:1rem}'],
    ['p { font-size : 12pt; }', 'p { font-size : 1rem; }'],
    ['p{color:red;line-height:24px}', 'p{color:red;line-height:1.5rem}'],
    ['p{FONT-SIZE:.5PX}', 'p{FONT-SIZE:0.0313rem}'],
    ['p{font-weight:normal}', 'p{font-weight:var(--kanso-font-weight, normal)}'],
    ['p{font-weight:400 !important}', 'p{font-weight:var(--kanso-font-weight, 400) !important}'],
    ['p{text-align:justify}', 'p{text-align:var(--kanso-text-align, justify)}'],
    ['p{/* x */text-align: left;}', 'p{/* x */text-align: var(--kanso-text-align, left);}'],
  ])('lets the reader change %j', (css, expected) => expect(adaptPublisherCss(css)).toBe(expected));

  it.each([
    'h1{font-size:1.5em;line-height:1.2}',
    'b{font-weight:bold}',
    'b{font-weight:700}',
    'h1{text-align:center}',
    'p{text-align:right}',
    'p{text-align-last:left}',
    'p{margin:16px;border-width:1px;letter-spacing:1px}',
    'p{--my-font-size:16px}',
  ])('leaves %j alone', (css) => expect(adaptPublisherCss(css)).toBe(css));
});

describe('a chapter', () => {
  it('has its styles changed, but never its text', () => {
    const chapter = (style: string, attribute: string) =>
      `<html><head><style type="text/css">p{${style}}</style></head>` +
      `<body><p class="a" style="${attribute}">Write font-size:16px; and style="font-size:16px"</p>` +
      `<pre>p{ text-align:left }</pre></body></html>`;
    expect(adaptPublisherMarkup(chapter('font-size:16px', 'color:red;font-size:8px'))).toBe(
      chapter('font-size:1rem', 'color:red;font-size:0.5rem'),
    );
  });
});
