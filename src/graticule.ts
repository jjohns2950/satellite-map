import { wrap180 } from './orbit.ts';
import { phiFromY, xf, yf, type View } from './projection.ts';

const RAD = Math.PI / 180;
/** Line spacings in degrees. Each divides 360, so the grid meets itself when the map wraps. */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 90];
const MIN_SPACING_PX = 80;
const LINE = 'rgba(154, 168, 181, 0.2)';
const LABEL = '#9aa8b5';
const HALO = '#080c10';
const FONT = '11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** The finest spacing that keeps lines at least 80 px apart at this map scale. */
export const gridStep = (scale: number) => STEPS.find((s) => s * RAD * scale >= MIN_SPACING_PX) ?? 90;

export const latLabel = (d: number) => (d === 0 ? '0°' : `${Math.abs(d)}°${d < 0 ? 'S' : 'N'}`);
export const lonLabel = (d: number) => {
  const w = wrap180(d);
  return w === 0 ? '0°' : w === -180 ? '180°' : `${Math.abs(w)}°${w < 0 ? 'W' : 'E'}`;
};

export interface Grid {
  step: number;
  /** Latitudes on screen, poles excluded. */
  lats: number[];
  /** Longitudes on screen. `rel` is degrees from the map center; `lon` may run past 180 and needs wrapping. */
  lons: { lon: number; rel: number }[];
  phiMin: number;
  phiMax: number;
}

export function visibleGrid(view: View): Grid {
  const step = gridStep(view.scale);
  const phiMax = phiFromY(view.projection, view.cy / view.scale);
  const phiMin = phiFromY(view.projection, (view.cy - view.height) / view.scale);
  const lats: number[] = [];
  for (let k = Math.ceil(phiMin / RAD / step); k * step <= phiMax / RAD; k++) {
    if (Math.abs(k * step) < 90) lats.push(k * step || 0);
  }
  // Meridians bunch together towards the poles, so the row nearest a pole shows the widest range.
  // The left side is the longer one, if the two differ.
  const narrowest = xf(view.projection, Math.max(Math.abs(phiMin), Math.abs(phiMax)));
  const reach = Math.min(180, view.cx / (view.scale * narrowest) / RAD);
  const center = view.centerLon / RAD;
  const lons: Grid['lons'] = [];
  for (let k = Math.ceil((center - reach) / step - 1e-9); k * step <= center + reach + 1e-9; k++) {
    lons.push({ lon: k * step || 0, rel: k * step - center });
  }
  return { step, lats, lons, phiMin, phiMax };
}

const screenX = (view: View, relDeg: number, phi: number) =>
  view.cx + view.scale * relDeg * RAD * xf(view.projection, phi);
const screenY = (view: View, phi: number) => view.cy - view.scale * yf(view.projection, phi);

/** Grid lines, drawn over land so they can be followed across continents. */
export function drawGrid(ctx: CanvasRenderingContext2D, view: View) {
  const { lats, lons, phiMin, phiMax } = visibleGrid(view);
  ctx.beginPath();
  for (const lat of lats) {
    const y = screenY(view, lat * RAD);
    ctx.moveTo(Math.max(0, screenX(view, -180, lat * RAD)), y);
    ctx.lineTo(Math.min(view.width, screenX(view, 180, lat * RAD)), y);
  }
  const samples = view.projection === 'equirectangular' ? 1 : 36;
  for (const { rel } of lons) {
    if (Math.abs(rel) > 179.999) continue; // the map outline is already there
    for (let i = 0; i <= samples; i++) {
      const phi = phiMin + ((phiMax - phiMin) * i) / samples;
      const x = screenX(view, rel, phi);
      if (i === 0) ctx.moveTo(x, screenY(view, phi));
      else ctx.lineTo(x, screenY(view, phi));
    }
  }
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** A rectangle on screen, in CSS pixels. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Where a latitude label can go without sitting behind a panel: moved sideways towards the middle
 * of the map, or null if a panel spans that whole side. `middle` is where that middle is.
 */
export function clearOfPanels(x: number, y: number, width: number, middle: number, panels: readonly Box[]) {
  const onLeft = x + width / 2 < middle;
  for (const p of panels) {
    if (y + 8 < p.top || y - 8 > p.bottom || x > p.right + 4 || x + width < p.left - 4) continue;
    x = onLeft ? p.right + 6 : p.left - 6 - width;
  }
  const stillOnSide = onLeft ? x + width < middle : x > middle;
  return stillOnSide ? x : null;
}

/**
 * Degree labels: latitude down the left and right edges, longitude along the bottom. On narrow
 * screens longitude goes along the top, because the details panel opens over the bottom.
 * Returns the space each label takes.
 */
export function drawGridLabels(ctx: CanvasRenderingContext2D, view: View, panels: readonly Box[]): Box[] {
  const { step, lats, lons } = visibleGrid(view);
  const narrow = view.width <= 720;
  ctx.font = FONT;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = HALO;
  ctx.fillStyle = LABEL;
  const boxes: Box[] = [];
  const write = (text: string, x: number, y: number, left: number, width: number) => {
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
    boxes.push({ left, right: left + width, top: y - 7, bottom: y + 7 });
  };

  const pole = Math.PI / 2;
  const lonY = narrow
    ? Math.max(screenY(view, pole) - 10, view.top + 10)
    : Math.min(screenY(view, -pole) + 11, view.height - view.bottom - 9);
  const lonPhi = phiFromY(view.projection, (view.cy - lonY) / view.scale);
  ctx.textAlign = 'center';
  // Near a pole the lines may be too close for every label to fit; then label every other line.
  const widest = ctx.measureText('150°W').width;
  const spacing = step * RAD * view.scale * xf(view.projection, lonPhi);
  const every = spacing >= widest + 5 ? step : step * 2;
  for (const { lon, rel } of lons) {
    if (lon % every !== 0) continue;
    const x = screenX(view, rel, lonPhi);
    const hidden = panels.some(
      (p) => lonY + 6 > p.top && lonY - 6 < p.bottom && x + widest / 2 > p.left && x - widest / 2 < p.right,
    );
    if (!hidden && x > widest / 2 && x < view.width - widest / 2) {
      write(lonLabel(lon), x, lonY, x - widest / 2, widest);
    }
  }

  for (const lat of lats) {
    const y = screenY(view, lat * RAD);
    if (Math.abs(y - lonY) < 14 || y < view.top + 8 || y > view.height - view.bottom - 8) continue;
    const text = latLabel(lat);
    const { width } = ctx.measureText(text);
    const place = (x: number) => {
      const clear = clearOfPanels(x, y, width, view.cx, panels);
      if (clear !== null) write(text, clear, y, clear, width);
    };
    // Outside the map where there is room, otherwise just inside the map or screen edge.
    const left = screenX(view, -180, lat * RAD);
    ctx.textAlign = 'left';
    place(left - width - 6 >= 3 ? left - width - 6 : Math.max(left, 0) + 5);
    if (narrow) continue;
    const right = screenX(view, 180, lat * RAD);
    place(right + width + 6 <= view.width - 3 ? right + 6 : Math.min(right, view.width) - 5 - width);
  }
  return boxes;
}
