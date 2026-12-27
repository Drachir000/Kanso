import {
  clampPan,
  clampPinchScale,
  clampScale,
  FIT,
  fitInto,
  isPinchedAway,
  isSwipedAway,
  scaleByWheel,
  toggleZoom,
  zoomAround,
  type Point,
  type Transform,
} from '@/core/lightbox-transform';

/** A finger never rests perfectly still. Shorter movements still count as a tap. */
const TAP_SLOP_PX = 8;
const DOUBLE_TAP_MS = 300;
/** Longer presses are not taps. */
const MAX_PRESS_MS = 500;
const DOUBLE_TAP_PX = 40;

/** How long a released image keeps gliding, and how far back its speed is measured. */
const GLIDE_MS = 350;
const SPEED_WINDOW_MS = 100;
const SETTLE_MS = 220;
const WHEEL_MS = 120;
/** Some mice report lines or pages instead of pixels. */
const WHEEL_UNIT_PX = [1, 40, 800];

interface LightboxOptions {
  /** Receives all gestures. Its centre may differ from that of the image. */
  surface: HTMLElement;
  /** Fills the area in which the whole image has to fit, and contains it (`object-fit`). */
  image: HTMLImageElement;
  /** Fades while the image is dragged away. */
  backdrop: HTMLElement;
  animated: boolean;
  onTap: () => void;
  onDismiss: () => void;
}

/** What the fingers held when the last one came down or went up. */
interface Grip {
  transform: Transform;
  center: Point;
  /** Between two fingers. 0 for only one. */
  distance: number;
}

/**
 * Zooming, panning and dismissing with fingers, mouse and wheel. Writes to the elements directly,
 * because rendering with React for every movement would be too slow for a 120 Hz screen.
 *
 * Returns a function that stops it.
 */
export function attachLightboxGestures(options: LightboxOptions): () => void {
  const { surface, image, backdrop, animated, onTap, onDismiss } = options;
  const attachedAt = performance.now();
  const pointers = new Map<number, Point>();
  let transform = FIT;
  let grip: Grip | null = null;
  /** Recent places of a single finger. */
  let track: (Point & { time: number })[] = [];
  let pressedAt = 0;
  let hasMoved = false;
  let wasPinched = false;
  let firstTap: { point: Point; timer: ReturnType<typeof setTimeout> } | null = null;

  const screen = () => ({ width: image.offsetWidth, height: image.offsetHeight });
  const keepInside = (next: Transform) => {
    const { naturalWidth: width, naturalHeight: height } = image;
    return clampPan(next, fitInto({ width, height }, screen()), screen());
  };

  const show = (next: Transform, { duration = 0, dimming = 1 } = {}) => {
    transform = next;
    const ms = animated ? duration : 0;
    image.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.2, 0, 0, 1)` : 'none';
    backdrop.style.transition = ms ? `opacity ${ms}ms` : 'none';
    image.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.scale})`;
    backdrop.style.opacity = String(dimming);
  };

  /** Stops an animation where it is right now, so that a finger can take over without a jump. */
  const freeze = () => {
    const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(image).transform);
    show({ scale: a, x: e, y: f });
  };

  /** Relative to the centre of the image's area. */
  const toPoint = ({ clientX, clientY }: MouseEvent): Point => {
    const { left, top } = surface.getBoundingClientRect();
    return {
      x: clientX - left - image.offsetLeft - image.offsetWidth / 2,
      y: clientY - top - image.offsetTop - image.offsetHeight / 2,
    };
  };

  const readPointers = (): Omit<Grip, 'transform'> | null => {
    const [first, second] = pointers.values();
    if (!first) return null;
    if (!second) return { center: first, distance: 0 };
    return {
      center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
      distance: Math.hypot(first.x - second.x, first.y - second.y),
    };
  };
  const holdAnew = () => {
    const held = readPointers();
    grip = held && { ...held, transform };
    track = [];
  };

  const speedAt = (time: number): Point => {
    const recent = track.filter((point) => time - point.time <= SPEED_WINDOW_MS);
    const [first] = recent;
    const last = recent.at(-1);
    if (!first || !last || last.time <= first.time) return { x: 0, y: 0 };
    const duration = last.time - first.time;
    return { x: (last.x - first.x) / duration, y: (last.y - first.y) / duration };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || pointers.size === 2) return;
    surface.setPointerCapture(event.pointerId);
    if (pointers.size === 0) {
      pressedAt = performance.now();
      hasMoved = false;
      wasPinched = false;
    }
    pointers.set(event.pointerId, toPoint(event));
    if (pointers.size === 2) hasMoved = wasPinched = true;
    freeze();
    holdAnew();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, toPoint(event));
    const now = readPointers();
    if (!now || !grip) return;
    const x = now.center.x - grip.center.x;
    const y = now.center.y - grip.center.y;
    if (!hasMoved) {
      if (Math.hypot(x, y) < TAP_SLOP_PX) return;
      hasMoved = true;
      holdAnew();
      return;
    }
    // Keeps Chromium from drawing the image anew for every step. Has to end with the gesture,
    // because an enlarged image stays blurry for as long.
    image.style.willChange = 'transform';

    const before = grip.transform;
    if (now.distance > 0 && grip.distance > 0) {
      const scale = clampPinchScale((before.scale * now.distance) / grip.distance);
      show(keepInside(zoomAround(before, scale, grip.center, now.center)));
      return;
    }
    track.push({ ...now.center, time: event.timeStamp });
    if (before.scale > 1) show(keepInside({ ...before, x: before.x + x, y: before.y + y }));
    else if (!wasPinched) {
      const down = Math.max(0, y);
      show({ ...FIT, y: down }, { dimming: 1 - Math.min(1, down / screen().height) });
    }
  };

  const onPointerEnd = (event: PointerEvent) => {
    const now = readPointers();
    if (!pointers.delete(event.pointerId) || !now || !grip) return;
    const { center, transform: before } = grip;
    const wasPinching = now.distance > 0;
    const isCancelled = event.type === 'pointercancel';
    const speed = speedAt(event.timeStamp);
    holdAnew();
    if (pointers.size === 0) image.style.willChange = '';
    if (!hasMoved) {
      // This finger may have stopped an animation halfway.
      show(keepInside({ ...transform, scale: clampScale(transform.scale) }), {
        duration: SETTLE_MS,
      });
      // Not in a `click` event: Chromium leaves it out for the first tap after a flick.
      if (!isCancelled) onPointerTap(event);
      return;
    }

    if (wasPinching) {
      if (!isCancelled && isPinchedAway(transform.scale)) onDismiss();
      else if (transform.scale < 1) {
        show(FIT, { duration: SETTLE_MS });
        holdAnew();
      }
      return;
    }
    if (before.scale > 1) {
      if (isCancelled) return;
      const { scale, x, y } = transform;
      const target = { scale, x: x + (speed.x * GLIDE_MS) / 2, y: y + (speed.y * GLIDE_MS) / 2 };
      show(keepInside(target), { duration: GLIDE_MS });
      return;
    }
    const moved = { x: now.center.x - center.x, y: now.center.y - center.y };
    if (!isCancelled && !wasPinched && isSwipedAway(moved, speed.y, screen().height)) onDismiss();
    else show(FIT, { duration: SETTLE_MS });
  };

  const onPointerTap = (event: PointerEvent) => {
    const now = performance.now();
    if (now - pressedAt > MAX_PRESS_MS) return;
    // The second tap of somebody who tapped twice on the image in the book.
    if (now - attachedAt < DOUBLE_TAP_MS) return;
    const point = toPoint(event);
    const previous = firstTap;
    if (previous) clearTimeout(previous.timer);
    firstTap = null;
    if (
      previous &&
      Math.hypot(point.x - previous.point.x, point.y - previous.point.y) < DOUBLE_TAP_PX
    ) {
      show(keepInside(toggleZoom(transform, point)), { duration: SETTLE_MS });
      return;
    }
    const timer = setTimeout(() => {
      firstTap = null;
      onTap();
    }, DOUBLE_TAP_MS);
    firstTap = { point, timer };
  };

  /** Only for keyboards and screen readers, which have no pointer and cannot tap twice. */
  const onClick = (event: MouseEvent) => {
    if (event.detail === 0) onTap();
  };

  const onWheel = (event: WheelEvent) => {
    // Otherwise the browser would enlarge the whole page when Ctrl is held.
    event.preventDefault();
    if (pointers.size > 0) return;
    const delta = event.deltaY * (WHEEL_UNIT_PX[event.deltaMode] ?? 1);
    const scale = scaleByWheel(transform.scale, delta, event.ctrlKey);
    if (scale === transform.scale) return;
    const next = keepInside(zoomAround(transform, scale, toPoint(event)));
    // A mouse wheel moves in coarse steps, while a trackpad is smooth by itself.
    show(next, { duration: event.ctrlKey ? 0 : WHEEL_MS });
  };

  // Rotating the device changes how far the image may go.
  const resizeObserver = new ResizeObserver(() => show(keepInside(transform)));
  resizeObserver.observe(surface);

  const listening = new AbortController();
  const { signal } = listening;
  surface.addEventListener('pointerdown', onPointerDown, { signal });
  surface.addEventListener('pointermove', onPointerMove, { signal });
  surface.addEventListener('pointerup', onPointerEnd, { signal });
  surface.addEventListener('pointercancel', onPointerEnd, { signal });
  surface.addEventListener('click', onClick, { signal });
  surface.addEventListener('wheel', onWheel, { signal, passive: false });
  return () => {
    listening.abort();
    resizeObserver.disconnect();
    if (firstTap) clearTimeout(firstTap.timer);
  };
}
