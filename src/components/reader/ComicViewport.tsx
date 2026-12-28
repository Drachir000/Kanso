import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  isTwoUp,
  layOutComic,
  leftToRight,
  percentAt,
  visiblePages,
  type ComicLayout,
  type ComicSlot,
  type PageBox,
} from '@/core/comic-layout';
import { comicDirection } from '@/core/comic-settings';
import { placeColumns } from '@/core/display-copy';
import type { Size } from '@/core/lightbox-transform';
import type { PageDirection } from '@/core/reading-mode';
import { resolveComicTap } from '@/core/tap-zones';
import type { DisplayImage } from '@/engines/comic/image-decoder';
import { detectEdgeDrag } from '@/engines/edge-drag';
import { comicModeFor, useComicMode, useComicStore } from '@/store/comic-store';
import { brightnessDrag } from '@/store/brightness-store';
import { useImageFilter, useSettingsStore } from '@/store/settings-store';
import { closeFloatingPanel } from '@/store/ui-store';
import { detectComicGestures } from './comic-gestures';
import { ComicScroller } from './comic-scroller';
import { FooterClock } from './FooterClock';
import { describePages } from './page-label';

/** Height of the line with the page number. */
const FOOTER_PX = 48;

/**
 * The pages of a comic, with nothing on top of them. Its size must not depend on whether the
 * controls or Android's system bars are visible, or the page would jump whenever they appear.
 */
export function ComicViewport() {
  const sizes = useComicStore((state) => state.sizes);
  const info = useComicStore((state) => state.info);
  const mode = useComicMode();
  const { fitMode, spreadMode, coverSolo, wideSpreadBehavior, background } = useSettingsStore(
    (settings) => settings['preset:comic'],
  );
  const frame = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const scroller = useRef<ComicScroller>(null);
  const [screen, setScreen] = useState<Size | null>(null);

  const layout = useMemo(
    () =>
      screen &&
      layOutComic({
        mode,
        sizes,
        screen,
        fitMode,
        wideSpreadBehavior,
        coverSolo,
        twoUp: isTwoUp(mode, spreadMode === 'auto-2up', screen),
      }),
    [mode, sizes, screen, fitMode, wideSpreadBehavior, coverSolo, spreadMode],
  );
  const direction = comicDirection(mode, info);

  useLayoutEffect(() => {
    if (!frame.current || !area.current || !track.current) return;
    const store = useComicStore.getState();
    const own = new ComicScroller(area.current, track.current, store.position, {
      onShow: (shown, offset) => store.showPages(visiblePages(shown, offset), shown.isTwoUp),
      onMove: (shown, offset, position) => store.moveTo(position, percentAt(shown, offset)),
      onScroll: () => store.setHudVisible(false),
    });
    scroller.current = own;
    const detach = store.attachView({
      step: (step) => own.step(step),
      goTo: (position) => own.goTo(position),
      focus: () => area.current?.focus({ preventScroll: true }),
    });
    const stopGestures = watchGestures(frame.current, own);
    const resizing = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setScreen({ width, height });
    });
    resizing.observe(area.current);
    return () => {
      resizing.disconnect();
      stopGestures();
      detach();
      own.destroy();
      scroller.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (layout) scroller.current?.setLayout(layout);
    // Sideways, pages from the right have to be looked at from the other end.
  }, [layout, direction]);

  const isPaged = mode !== 'webtoon';
  const isSideways = mode === 'manga-rtl' || mode === 'comic-ltr';
  const flow = isSideways ? 'flex overflow-x-auto overflow-y-hidden' : 'overflow-y-auto';
  const snapping = isPaged ? (isSideways ? 'snap-x snap-mandatory' : 'snap-y snap-mandatory') : '';

  return (
    <div
      ref={frame}
      data-comic-mode={mode}
      className={`absolute inset-0 ${isPaged ? 'pt-safe-0 px-safe-0' : ''} ${
        background === 'oled-black' ? 'bg-black text-neutral-400' : 'bg-bg text-muted'
      }`}
    >
      <div
        ref={area}
        role="group"
        aria-label="Pages"
        tabIndex={-1}
        dir={isSideways ? direction : 'ltr'}
        className={`h-full touch-pan-x touch-pan-y [scrollbar-width:none] overscroll-contain outline-none [overflow-anchor:none] ${flow} ${snapping}`}
      >
        <div ref={track} className={isSideways ? 'flex h-full' : 'w-full'}>
          {layout?.slots.map((slot) => (
            <Slot key={slot.pages[0]?.index} slot={slot} layout={layout} direction={direction} />
          ))}
        </div>
      </div>
      {layout && <PageCounter layout={layout} />}
    </div>
  );
}

function watchGestures(frame: HTMLElement, scroller: ComicScroller): () => void {
  const readMode = () => comicModeFor(useComicStore.getState(), useSettingsStore.getState());
  // Before the others, since a touch can only belong to one of them.
  const stopEdgeDrag = detectEdgeDrag(frame, { handler: () => brightnessDrag });
  const stopGestures = detectComicGestures(frame, {
    isIgnored: () => readMode() === 'webtoon' && scroller.isMoving,
    onTap: ({ x, y }) => {
      closeFloatingPanel();
      const { left, top, width, height } = frame.getBoundingClientRect();
      const { step, setHudVisible, hudVisible } = useComicStore.getState();
      const { tapZones } = useSettingsStore.getState();
      const point = { x: x - left, y: y - top };
      switch (resolveComicTap(point, { width, height }, readMode(), tapZones)) {
        case 'next-page':
          step('forward');
          break;
        case 'previous-page':
          step('back');
          break;
        case 'toggle-hud':
          setHudVisible(!hudVisible);
      }
    },
    onZoom: (target) => {
      const { openPage, visible } = useComicStore.getState();
      // A tap next to a page that does not fill the screen means that page, too.
      const hit = target.closest<HTMLElement>('[data-page]')?.dataset['page'];
      void openPage(hit === undefined ? visible.first : Number(hit));
    },
  });
  return () => {
    stopEdgeDrag();
    stopGestures();
  };
}

/** Only pages in memory have an image. All others are empty boxes of the right size. */
const Slot = memo(function Slot(props: {
  slot: ComicSlot;
  layout: ComicLayout;
  direction: PageDirection;
}) {
  const { slot, layout, direction } = props;
  const { axis, isPaged, screen, screenLength } = layout;
  const isSideways = axis === 'x';
  const isLong = isPaged && slot.length > screenLength;
  const overflows = isPaged && slot.breadth > (isSideways ? screen.height : screen.width) + 1;
  const pages = leftToRight(slot.pages, direction).map((page) => (
    <ComicPage key={page.index} page={page} />
  ));

  if (!isPaged) {
    return (
      <div style={{ height: slot.length }} className="flex justify-center">
        {pages}
      </div>
    );
  }
  const marker = `absolute snap-start snap-always group-data-settled:snap-align-none ${
    isSideways ? 'inset-y-0' : 'inset-x-0'
  }`;
  const size = isSideways ? { width: screenLength } : { height: screenLength };
  return (
    <div
      style={isSideways ? { width: slot.length } : { height: slot.length }}
      className={`relative shrink-0 snap-always ${isSideways ? 'h-full' : 'w-full'} ${
        isLong ? 'group data-settled:snap-start' : 'snap-start'
      }`}
    >
      {isLong && (
        <>
          <span style={size} className={`${marker} ${isSideways ? 'start-0' : 'top-0'}`} />
          <span style={size} className={`${marker} ${isSideways ? 'end-0' : 'bottom-0'}`} />
        </>
      )}
      <div
        // Only decides where a page starts that has to be scrolled sideways.
        dir={overflows && !isSideways ? direction : 'ltr'}
        className={`relative h-full [scrollbar-width:none] ${
          !overflows ? '' : isSideways ? 'overflow-y-auto' : 'overflow-x-auto overflow-y-hidden'
        }`}
      >
        <div className="flex min-h-full w-max min-w-full items-center justify-center">{pages}</div>
      </div>
    </div>
  );
});

function ComicPage({ page: { index, width, height } }: { page: PageBox }) {
  const page = useComicStore((state) => state.pages.get(index));
  return (
    <div data-page={index} style={{ width, height }} className="relative shrink-0 overflow-hidden">
      {page?.status === 'ready' && (
        <PageImage image={page.image} label={`Page ${index + 1}`} width={width} />
      )}
      {page?.status === 'failed' && (
        <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm">
          Page {index + 1} can’t be shown. Its file may be damaged.
        </p>
      )}
    </div>
  );
}

/** Lets every touch through to the page, so the browser offers no menu for the smaller copy. */
const IMAGE = 'pointer-events-none max-w-none select-none';

function PageImage(props: { image: DisplayImage; label: string; width: number }) {
  const { displayUrl, columns } = props.image;
  const filter = useImageFilter() ?? undefined;
  if (!columns) {
    return (
      <img
        src={displayUrl}
        alt={props.label}
        draggable={false}
        style={{ filter }}
        className={`${IMAGE} size-full`}
      />
    );
  }
  return placeColumns(columns, props.width).map((box, index) => (
    <div
      key={index}
      style={{ top: box.top, height: box.height }}
      className="absolute inset-x-0 overflow-hidden"
    >
      <img
        src={displayUrl}
        alt={index === 0 ? props.label : ''}
        draggable={false}
        style={{
          filter,
          left: box.imageLeft,
          top: box.imageTop,
          width: box.imageWidth,
          height: box.imageHeight,
        }}
        className={`${IMAGE} absolute`}
      />
    </div>
  ));
}

/** Only appears where it covers nothing of the page. */
function PageCounter({ layout }: { layout: ComicLayout }) {
  const visible = useComicStore((state) => state.visible);
  const slot = layout.slots[layout.slotOfPage[visible.first] ?? 0];
  if (!layout.isPaged || !slot) return null;
  const pageHeight = Math.max(...slot.pages.map((page) => page.height));
  if ((layout.screen.height - pageHeight) / 2 < FOOTER_PX) return null;
  return (
    <footer
      style={{ height: FOOTER_PX }}
      className="pointer-events-none absolute inset-x-0 bottom-0 grid place-items-center pb-footer text-xs tabular-nums"
    >
      <p>
        {describePages(visible)} / {layout.slotOfPage.length}
        <FooterClock />
      </p>
    </footer>
  );
}
