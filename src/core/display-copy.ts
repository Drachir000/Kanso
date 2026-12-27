import type { ImageSize } from './image-size';

/**
 * How to show an image that is too large for graphics chips.
 *
 * Shrinking a long strip until its height fits would leave it too narrow to read. So it is cut
 * into pieces, which stand next to each other on the copy, like the columns of a newspaper.
 */
export interface DisplayCopy {
  /** Of the whole copy, in pixels. */
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** 1 means that the copy is simply a smaller image. */
  readonly columnCount: number;
  /** Of one piece, without the space around it. */
  readonly columnWidth: number;
  readonly columnHeight: number;
  /** Of all pieces together. */
  readonly stripHeight: number;
  /** Space around each piece. It repeats what is next to it, so that no seams show up. */
  readonly margin: number;
}

const COLUMN_MARGIN = 8;
/** Beyond this, even a strip of one pixel in width would not get any larger. */
const MAX_COLUMNS = 64;

/** Null if the image can be shown as it is. */
export function planDisplayCopy(
  { width, height }: ImageSize,
  maxDimension: number,
  { allowColumns = false }: { allowColumns?: boolean } = {},
): DisplayCopy | null {
  const plainScale = maxDimension / Math.max(width, height);
  if (plainScale >= 1) return null;

  let best = { scale: plainScale, columnCount: 1 };
  const room = maxDimension - 2 * COLUMN_MARGIN;
  for (let count = 2; allowColumns && count <= MAX_COLUMNS; count += 1) {
    const widthPerColumn = Math.floor(maxDimension / count) - 2 * COLUMN_MARGIN;
    if (widthPerColumn < 1) break;
    const scale = Math.min(1, (count * room) / height, widthPerColumn / width);
    if (scale > best.scale) best = { scale, columnCount: count };
  }

  const { scale, columnCount } = best;
  const round = (value: number) => Math.max(1, Math.round(value * scale));
  if (columnCount === 1) {
    const copy = { width: round(width), height: round(height) };
    return {
      ...copy,
      scale,
      columnCount,
      columnWidth: copy.width,
      columnHeight: copy.height,
      stripHeight: copy.height,
      margin: 0,
    };
  }
  const stripHeight = Math.min(round(height), columnCount * room);
  const columnWidth = Math.max(1, Math.floor(width * scale));
  const columnHeight = Math.ceil(stripHeight / columnCount);
  return {
    width: columnCount * (columnWidth + 2 * COLUMN_MARGIN),
    height: columnHeight + 2 * COLUMN_MARGIN,
    scale,
    columnCount,
    columnWidth,
    columnHeight,
    stripHeight,
    margin: COLUMN_MARGIN,
  };
}

/** Where one piece of a strip belongs on the page, and how to move the copy behind it. */
export interface ColumnBox {
  /** Of the piece on the page. */
  top: number;
  height: number;
  /** Of the whole copy, relative to the piece. */
  imageLeft: number;
  imageTop: number;
  imageWidth: number;
  imageHeight: number;
}

/** Lays the pieces of a strip out below each other on a page that is `pageWidth` wide. */
export function placeColumns(copy: DisplayCopy, pageWidth: number): ColumnBox[] {
  const { columnCount, columnWidth, columnHeight, stripHeight, margin } = copy;
  const zoom = pageWidth / columnWidth;
  return Array.from({ length: columnCount }, (_, index) => {
    const start = index * columnHeight;
    const end = Math.min(stripHeight, start + columnHeight);
    const isLast = index === columnCount - 1;
    return {
      top: start * zoom,
      // Reaches a little below the next piece. Otherwise rounding could leave a gap between them.
      height: (end - start + (isLast ? 0 : margin / 2)) * zoom,
      imageLeft: -(index * (columnWidth + 2 * margin) + margin) * zoom,
      imageTop: -margin * zoom,
      imageWidth: copy.width * zoom,
      imageHeight: copy.height * zoom,
    };
  });
}
