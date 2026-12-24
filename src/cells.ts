import { wrap180 } from './orbit.ts';
import { xf, yf, type ProjectionName, type View } from './projection.ts';

const RAD = Math.PI / 180;
/** Files store coordinates as whole hundredths of a degree. */
const UNITS = 100;
/** Side of a cell in degrees. scripts/build-map.mjs cuts every layer into these. */
const CELL = 10;
/** Points nearer than this many pixels to the last one drawn are skipped. */
const MIN_STEP_PX = 0.6;

/** `[column, row, min_zoom, outlines]`, plus 1 for a dashed line. */
export type CellRow = [col: number, row: number, min: number, outlines: string, dashed?: number];

/** Coordinates of every outline in a cell, end to end. `ends` holds the index after each outline's last point. */
interface Outlines {
  x: Int16Array;
  y: Int16Array;
  ends: number[];
}

/** One 10 degree square of one map layer. Its outlines are decoded the first time it is drawn. */
export interface Cell {
  /** Degrees. */
  west: number;
  row: number;
  min: number;
  dashed: boolean;
  outlines: string | Outlines;
}

/** Rows are sorted by min_zoom in the file, which lets drawing stop at the first that is too fine. */
export const readCells = (rows: readonly CellRow[]): Cell[] =>
  rows.map(([col, row, min, outlines, dashed]) => ({ west: col * CELL - 180, row, min, dashed: dashed === 1, outlines }));

const DIGITS = new Uint8Array(128);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'].forEach((c, i) => (DIGITS[c.charCodeAt(0)] = i));
const SPACE = 32;

/** Reads the base-64 variable-length steps that scripts/build-map.mjs writes. */
export function decode(text: string, west: number, row: number): Outlines {
  const x: number[] = [];
  const y: number[] = [];
  const ends: number[] = [];
  const start = [west * UNITS, (row * CELL - 90) * UNITS];
  let at = [...start];
  let axis = 0;
  let value = 0;
  let shift = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === SPACE) {
      ends.push(x.length);
      at = [...start];
      continue;
    }
    const digit = DIGITS[code];
    value |= (digit & 31) << shift;
    shift += 5;
    if (digit & 32) continue;
    at[axis] += value & 1 ? -(value >>> 1) : value >>> 1;
    if (axis === 1) {
      x.push(at[0]);
      y.push(at[1]);
    }
    axis = 1 - axis;
    value = shift = 0;
  }
  ends.push(x.length);
  return { x: Int16Array.from(x), y: Int16Array.from(y), ends };
}

/** Both projections depend on latitude alone, so one table of every hundredth of a degree covers them. */
const tables = new Map<ProjectionName, { xs: Float64Array; ys: Float64Array }>();
function tableFor(p: ProjectionName) {
  let table = tables.get(p);
  if (!table) {
    const phis = Float64Array.from({ length: 180 * UNITS + 1 }, (_, i) => (i / UNITS - 90) * RAD);
    table = { xs: phis.map((phi) => xf(p, phi)), ys: phis.map((phi) => yf(p, phi)) };
    tables.set(p, table);
  }
  return table;
}

/** Where a cell appears: how far to shift its longitudes, in degrees. Twice if the map edge cuts through it. */
export function placesInView(view: View, west: number, row: number): number[] {
  const { xs, ys } = tableFor(view.projection);
  const bottom = row * CELL * UNITS;
  const top = bottom + CELL * UNITS;
  if (view.cy - view.scale * ys[top] > view.height || view.cy - view.scale * ys[bottom] < 0) return [];
  const rel = wrap180(west - view.centerLon / RAD);
  // Rows narrow towards the poles, so the wider of a cell's two edges may be either one.
  const k = view.scale * RAD;
  const inView = (left: number) => {
    const right = left + CELL;
    return (
      view.cx + k * Math.max(right * xs[top], right * xs[bottom]) >= 0 &&
      view.cx + k * Math.min(left * xs[top], left * xs[bottom]) <= view.width
    );
  };
  return (rel + CELL > 180 ? [rel, rel - 360] : [rel]).filter(inView).map((left) => left - west);
}

/** Which side of the screen a point is off, as bits, with room for the width of a line. */
const offScreen = (view: View, x: number, y: number) =>
  (x < -2 ? 1 : x > view.width + 2 ? 2 : 0) | (y < -2 ? 4 : y > view.height + 2 ? 8 : 0);

/**
 * Adds every cell in view to the current path, up to a min_zoom. Stroking is slow, so parts of a line that
 * are off screen are left out. Areas need their whole outline, and dashes would creep along if a line
 * began at the edge of the screen.
 */
export function traceCells(
  ctx: CanvasRenderingContext2D,
  view: View,
  cells: readonly Cell[],
  maxZoom: number,
  kind: 'area' | 'line' | 'dashed line',
) {
  const { xs, ys } = tableFor(view.projection);
  const { cx, cy, scale } = view;
  const k = (scale * RAD) / UNITS;
  for (const cell of cells) {
    if (cell.min > maxZoom) break;
    if (cell.dashed !== (kind === 'dashed line')) continue;
    for (const shift of placesInView(view, cell.west, cell.row)) {
      if (typeof cell.outlines === 'string') cell.outlines = decode(cell.outlines, cell.west, cell.row);
      const { x, y, ends } = cell.outlines;
      const dx = shift * UNITS;
      let i = 0;
      for (const end of ends) {
        let lastX = Infinity;
        let lastY = Infinity;
        let lastOff = 0;
        let isPenDown = false;
        for (const first = i; i < end; i++) {
          const row = y[i] + 90 * UNITS;
          const px = cx + k * (x[i] + dx) * xs[row];
          const py = cy - scale * ys[row];
          const isEnd = i === first || i === end - 1;
          if (!isEnd && Math.abs(px - lastX) < MIN_STEP_PX && Math.abs(py - lastY) < MIN_STEP_PX) continue;
          const off = kind === 'line' ? offScreen(view, px, py) : 0;
          if (i > first) {
            if (off & lastOff) {
              isPenDown = false;
            } else {
              if (!isPenDown) ctx.moveTo(lastX, lastY);
              ctx.lineTo(px, py);
              isPenDown = true;
            }
          }
          lastX = px;
          lastY = py;
          lastOff = off;
        }
      }
    }
  }
}
