import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { placeMenu, type Box, type MenuSide } from '@/core/menu-placement';

/** For menus. With fingers, the handles of the selection hang below it, and the hand covers what is there. */
const GAP_PX = { mouse: 12, touch: 30 };

/**
 * A box next to something on the page, which stays usable. It is always completely on the screen
 * and clear of cutouts, system bars and the keyboard.
 */
export function FloatingBox(props: {
  /** Where the thing is that this belongs to. */
  anchor: Box;
  role: 'toolbar' | 'dialog';
  label: string;
  /** By default, a menu that is clear of the fingers. */
  placement?: { prefer: MenuSide; gap: number };
  /** Appears a moment later, for what may be gone by then. */
  isDelayed?: boolean;
  children: ReactNode;
}) {
  const { anchor } = props;
  const { prefer, gap } = props.placement ?? {};
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const [areaElement, boxElement] = [area.current, box.current];
    if (!areaElement || !boxElement) return;
    const place = () => {
      const isTouch = window.matchMedia('(pointer: coarse)').matches;
      const bounds = areaElement.getBoundingClientRect();
      const { left, top } = placeMenu({
        anchor,
        menu: { width: boxElement.offsetWidth, height: boxElement.offsetHeight },
        bounds,
        prefer: prefer ?? (isTouch ? 'below' : 'above'),
        gap: gap ?? (isTouch ? GAP_PX.touch : GAP_PX.mouse),
      });
      boxElement.style.left = `${left - bounds.left}px`;
      boxElement.style.top = `${top - bounds.top}px`;
    };
    place();
    const resizing = new ResizeObserver(place);
    resizing.observe(areaElement);
    resizing.observe(boxElement);
    return () => resizing.disconnect();
  }, [anchor, prefer, gap]);

  return (
    <div className="pointer-events-none fixed inset-0 z-30 pt-safe-2 pb-safe-2 px-safe-2">
      <div ref={area} className="relative size-full">
        <div
          ref={box}
          role={props.role}
          aria-label={props.label}
          className={`pointer-events-auto absolute w-max max-w-full rounded-2xl border border-line bg-bg text-ink shadow-lg ${
            props.isDelayed ? 'animate-[fade-in_120ms_150ms_both]' : 'animate-[fade-in_120ms_both]'
          }`}
        >
          {props.children}
        </div>
      </div>
    </div>
  );
}
