/** Android's selection handles send no events when the finger is lifted. */
const SETTLE_MS = 150;

/**
 * Reports the selected text of a document once the reader pauses, and null as soon as nothing is
 * selected any more. With a mouse, it waits until the button is released.
 *
 * Chapters live in iframes with a selection of their own, so this has to be attached to each of
 * them. Returns a function that detaches it again.
 */
export function watchSelection(doc: Document, onChange: (range: Range | null) => void): () => void {
  let isPressed = false;
  let isReported = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const readRange = () => {
    const selection = doc.getSelection();
    return selection?.type === 'Range' ? selection.getRangeAt(0).cloneRange() : null;
  };
  const report = () => {
    const range = readRange();
    if (!range && !isReported) return;
    isReported = range !== null;
    onChange(range);
  };

  const onSelectionChange = () => {
    clearTimeout(timer);
    if (!readRange()) report();
    else if (!isPressed) timer = setTimeout(report, SETTLE_MS);
  };
  const onPointerDown = (event: Event) => {
    isPressed = (event as PointerEvent).pointerType === 'mouse';
  };
  const onPointerUp = () => {
    if (!isPressed) return;
    isPressed = false;
    clearTimeout(timer);
    // A click that removes the selection only does so after this event.
    timer = setTimeout(report);
  };

  doc.addEventListener('selectionchange', onSelectionChange);
  doc.addEventListener('pointerdown', onPointerDown);
  doc.addEventListener('pointerup', onPointerUp);
  doc.addEventListener('pointercancel', onPointerUp);
  return () => {
    clearTimeout(timer);
    doc.removeEventListener('selectionchange', onSelectionChange);
    doc.removeEventListener('pointerdown', onPointerDown);
    doc.removeEventListener('pointerup', onPointerUp);
    doc.removeEventListener('pointercancel', onPointerUp);
  };
}
