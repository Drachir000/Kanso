import { create } from 'zustand';
import { clampBrightness, draggedBrightness, isInBrightnessStrip } from '@/core/brightness-gesture';
import type { EdgeDragHandler } from '@/engines/edge-drag';
import {
  getScreenBrightness,
  isAndroid,
  onAppHidden,
  onAppShown,
  setScreenBrightness,
} from '@/services/system-service';
import { useSettingsStore } from './settings-store';

interface BrightnessState {
  /** What the reader has chosen for this visit. Null while the system decides. */
  level: number | null;
  isAdjusting: boolean;
}

/** The brightness while a book is open. It is never saved, because the next room may be brighter. */
export const useBrightnessStore = create<BrightnessState>()(() => ({
  level: null,
  isAdjusting: false,
}));

const SYSTEM = -1;
/** Where a drag starts if nobody knows how bright the screen is. */
const unknownBrightness = () => (isAndroid() ? 0.5 : 1);

/** A finger moves faster than the messages to Android. Only the latest value matters. */
let waiting: number | null = null;
let isSending = false;

async function send(value: number): Promise<void> {
  waiting = value;
  if (isSending) return;
  isSending = true;
  try {
    while (waiting !== null) {
      const next: number = waiting;
      waiting = null;
      await setScreenBrightness(next);
    }
  } catch (error) {
    console.error('Could not change the brightness', error);
  } finally {
    isSending = false;
  }
}

/** The side of the camera in CSS pixels. `styles/index.css` provides it. */
function readInsetLeft(): number {
  const inset = getComputedStyle(document.documentElement).getPropertyValue('--inset-left');
  return Number.parseFloat(inset) || 0;
}

let drag: { start: number | null; movedUp: number } | null = null;

function follow(): void {
  if (!drag || drag.start === null) return;
  const level = draggedBrightness(drag.start, drag.movedUp, window.innerHeight);
  useBrightnessStore.setState({ level, isAdjusting: true });
  void send(level);
}

/** For both kinds of books. */
export const brightnessDrag: EdgeDragHandler = {
  accepts: (x, isMouse) =>
    useSettingsStore.getState().brightnessGesture &&
    isInBrightnessStrip(x, { width: window.innerWidth, insetLeft: readInsetLeft(), isMouse }),

  onStart: () => {
    const own = { start: useBrightnessStore.getState().level, movedUp: 0 };
    drag = own;
    if (own.start !== null) {
      follow();
      return;
    }
    getScreenBrightness()
      .catch(() => SYSTEM)
      .then((value) => {
        own.start = value < 0 ? unknownBrightness() : clampBrightness(value);
        // The finger may be gone already, and then nothing should change any more.
        if (drag === own) follow();
      })
      .catch((error: unknown) => console.error('Could not read the brightness', error));
  },

  onMove: (movedUp) => {
    if (!drag) return;
    drag.movedUp = movedUp;
    follow();
  },

  onEnd: () => {
    drag = null;
    useBrightnessStore.setState({ isAdjusting: false });
  },
};

function giveBack(): void {
  drag = null;
  if (useBrightnessStore.getState().level === null) return;
  useBrightnessStore.setState({ level: null, isAdjusting: false });
  void send(SYSTEM);
}

/**
 * Has to run as long as any book is open. The system decides again as soon as that is over, and also
 * while another app is on the screen. Returns a function that ends it.
 */
export function watchBrightness(): () => void {
  const listening = Promise.all([
    onAppHidden(() => {
      if (useBrightnessStore.getState().level !== null) void send(SYSTEM);
    }),
    onAppShown(() => {
      const { level } = useBrightnessStore.getState();
      if (level !== null) void send(level);
    }),
  ]);
  const stopWatchingSettings = useSettingsStore.subscribe((now) => {
    // Without the gesture, nobody could change it back.
    if (!now.brightnessGesture) giveBack();
  });
  return () => {
    giveBack();
    stopWatchingSettings();
    void listening.then((stops) => stops.forEach((stop) => stop()));
  };
}
