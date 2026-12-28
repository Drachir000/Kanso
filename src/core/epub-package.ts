import { ChapterTextBuilder } from './chapter-text';
import { readMarkupTree, type MarkupElement } from './markup-tokens';

/*
 * Reads which files an EPUB consists of, without a DOM. The reader uses foliate-js for that. Both
 * have to count the chapters in the same way, so this follows its rules, even where they are odd.
 */

export interface EpubChapter {
  /** In the archive. */
  path: string;
  /** Start of every CFI in this chapter, such as `/6/4`. */
  cfiBase: string;
  /** What the chapter is called before any of `titlesById` applies. Empty if nobody knows. */
  title: string;
  /** What it is called from the element with this id on. */
  titlesById: ReadonlyMap<string, string>;
  /** Contains a table of contents, which would give away what later chapters are called. */
  hasContents: boolean;
}

interface TocEntry {
  label: string;
  path: string;
  /** Id of an element in the file. Empty if the entry means all of it. */
  fragment: string;
}

const PACKAGE_TYPE = 'application/oebps-package+xml';
const NCX_TYPE = 'application/x-dtbncx+xml';
const ROOT = 'https://invalid.invalid/';

/** Chapters in reading order. Null if this is no EPUB. `readText` returns null for missing files. */
export function readEpubChapters(readText: (path: string) => string | null): EpubChapter[] | null {
  const readTree = (path: string | undefined) => {
    const text = path === undefined ? null : readText(path);
    return text === null ? null : readMarkupTree(text);
  };

  const container = readTree('META-INF/container.xml');
  const packagePath = container
    ? findAll(container, 'rootfile')
        .find((file) => file.attributes.get('media-type') === PACKAGE_TYPE)
        ?.attributes.get('full-path')
    : undefined;
  const root = readTree(packagePath);
  const spine = root && childOf(root, 'spine');
  if (!root || !spine || packagePath === undefined) return null;

  const manifest = childrenOf(childOf(root, 'manifest'), 'item').map(({ attributes }) => ({
    id: attributes.get('id') ?? '',
    path: resolvePath(attributes.get('href') ?? '', packagePath),
    mediaType: attributes.get('media-type') ?? '',
    isNav: hasWord(attributes.get('properties'), 'nav'),
  }));
  const byId = new Map(manifest.map((item) => [item.id, item]));

  const navPath = manifest.find((item) => item.isNav)?.path;
  const nav = readTree(navPath);
  const ncxPath = (
    byId.get(spine.attributes.get('toc') ?? '') ??
    manifest.find((item) => item.mediaType === NCX_TYPE)
  )?.path;
  let toc = nav && navPath !== undefined ? readNav(nav, navPath) : null;
  if (!toc && ncxPath !== undefined) {
    const ncx = readTree(ncxPath);
    toc = ncx && readNcx(ncx, ncxPath);
  }

  const contentsPaths = new Set([
    navPath,
    ...childrenOf(childOf(root, 'guide'), 'reference')
      .filter(({ attributes }) => hasWord(attributes.get('type'), 'toc'))
      .map(({ attributes }) => splitHref(attributes.get('href') ?? '', packagePath).path),
  ]);

  const spinePosition = elementsOf(root).indexOf(spine);
  const files = elementsOf(spine).flatMap((itemref, position) => {
    const item = byId.get(itemref.attributes.get('idref') ?? '');
    // Entries without a file do not count as chapters.
    if (itemref.name !== 'itemref' || !item) return [];
    return [{ path: item.path, cfiBase: `/${toStep(spinePosition)}/${toStep(position)}` }];
  });
  const titles = assignTitles(
    files.map(({ path }) => path),
    toc ?? [],
  );
  return files.map((file, index) => ({
    ...file,
    ...(titles[index] ?? { title: '', titlesById: new Map() }),
    hasContents: contentsPaths.has(file.path),
  }));
}

/** CFIs count elements with even numbers. The odd ones are the text between them. */
const toStep = (elementIndex: number) => (elementIndex + 1) * 2;

/**
 * Chapters without an entry of their own belong to the last one before them. That is how the title
 * above the page works, too.
 */
function assignTitles(
  paths: readonly string[],
  toc: readonly TocEntry[],
): Pick<EpubChapter, 'title' | 'titlesById'>[] {
  let lastTitle = '';
  return paths.map((path) => {
    const first = toc.findIndex((entry) => entry.path === path);
    if (first < 0) return { title: lastTitle, titlesById: new Map() };
    const entries = toc.filter((entry) => entry.path === path);
    lastTitle = entries.at(-1)?.label ?? '';
    const start = toc[first]?.fragment === '' ? toc[first] : toc[first - 1];
    return {
      title: start?.label ?? '',
      titlesById: new Map(
        entries.filter(({ fragment }) => fragment !== '').map((e) => [e.fragment, e.label]),
      ),
    };
  });
}

function readNav(document: MarkupElement, base: string): TocEntry[] | null {
  const nav = findAll(document, 'nav').find(({ attributes }) =>
    hasWord(attributes.get('type'), 'toc'),
  );
  if (!nav) return null;
  const readList = (parent: MarkupElement): TocEntry[] =>
    childrenOf(childOf(parent, 'ol'), 'li').flatMap((item) => {
      const link = childOf(item, 'a') ?? childOf(item, 'span');
      const label = link ? textOf(link) || (link.attributes.get('title') ?? '') : '';
      return [{ label, ...splitHref(link?.attributes.get('href'), base) }, ...readList(item)];
    });
  return readList(nav);
}

function readNcx(document: MarkupElement, base: string): TocEntry[] {
  const readPoints = (parent: MarkupElement | undefined): TocEntry[] =>
    childrenOf(parent, 'navpoint').flatMap((point) => {
      const label = childOf(point, 'navlabel');
      const source = childOf(point, 'content')?.attributes.get('src');
      return [
        { label: label ? textOf(label) : '', ...splitHref(source, base) },
        ...readPoints(point),
      ];
    });
  return readPoints(childOf(document, 'navmap'));
}

const hasWord = (list: string | undefined, word: string) =>
  list?.split(/\s+/).includes(word) ?? false;

const elementsOf = (parent: MarkupElement | undefined): MarkupElement[] =>
  parent?.children.filter((child) => typeof child !== 'string') ?? [];

const childrenOf = (parent: MarkupElement | undefined, name: string): MarkupElement[] =>
  elementsOf(parent).filter((child) => child.name === name);

const childOf = (parent: MarkupElement, name: string): MarkupElement | undefined =>
  childrenOf(parent, name)[0];

/** All elements with this name, at any depth. */
const findAll = (parent: MarkupElement, name: string): MarkupElement[] =>
  elementsOf(parent).flatMap((child) => [
    ...(child.name === name ? [child] : []),
    ...findAll(child, name),
  ]);

/** Without readings above kanji. */
function textOf(element: MarkupElement): string {
  const builder = new ChapterTextBuilder<null>();
  const add = ({ name, children }: MarkupElement) => {
    builder.openElement(name);
    for (const child of children) {
      if (typeof child === 'string') builder.addText(child, null);
      else add(child);
    }
    builder.closeElement(name);
  };
  add(element);
  return builder
    .finish()
    .paragraphs.map(({ text }) => text)
    .join(' ');
}

function splitHref(href: string | undefined, base: string): { path: string; fragment: string } {
  if (!href) return { path: '', fragment: '' };
  const [path = '', fragment = ''] = resolvePath(href, base).split('#');
  return { path, fragment };
}

/** Turns an address in the file `base` into a path in the archive. */
function resolvePath(href: string, base: string): string {
  try {
    const url = new URL(href, ROOT + base);
    url.search = '';
    return decodeURI(url.href.replace(ROOT, ''));
  } catch {
    return href;
  }
}
