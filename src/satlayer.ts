import { CLASSES, CLASS_INDEX, STATIONS } from './classes.ts';
import type { Frame } from './feed.ts';
import { drawGridLabels, type Box } from './graticule.ts';
import type { LonLat } from './orbit.ts';
import { geodeticLat, REFERENCE_SCALE, splitAtEdge, xf, yf, type View } from './projection.ts';
import type { Catalog } from './protocol.ts';

const RAD = Math.PI / 180;
const TWO_PI = 2 * Math.PI;
const TEXT = '#dfe6ec';
const HALO = '#080c10';
const FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export interface Selection {
  id: number;
  name: string;
  classIndex: number;
  /** Null where the orbit model fails at the current map time. */
  position: LonLat | null;
  back: LonLat[];
  ahead: LonLat[];
}

/** How much nearer, in pixels, a Starlink must be to come before a dot that is drawn on top of it. */
const STARLINK_HANDICAP = 2;
/** Launch siblings are drawn at least this many pixels across, and everything else at this share of its opacity. */
const SIBLING_SIZE = 5;
const DIMMED = 0.25;

/**
 * Index of the satellite nearest a screen point and within `radius` of it, or -1. NaN positions are skipped.
 * `onTop` lists the ones drawn above the rest, so a Starlink among them needs no handicap.
 */
export function nearest(
  sx: Float32Array,
  sy: Float32Array,
  classes: Uint8Array,
  px: number,
  py: number,
  radius: number,
  onTop: readonly number[] = [],
): number {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < sx.length; i++) {
    const dx = sx[i] - px;
    const dy = sy[i] - py;
    const d2 = dx * dx + dy * dy;
    if (!(d2 <= radius * radius)) continue;
    const isUnderneath = classes[i] === CLASS_INDEX.starlink && !onTop.includes(i);
    const score = Math.sqrt(d2) + (isUnderneath ? STARLINK_HANDICAP : 0);
    if (score >= bestScore) continue;
    bestScore = score;
    best = i;
  }
  return best;
}

/** Every satellite, the tracks of the selected ones, and all labels. Redraws every frame. */
export class SatLayer {
  /** Class indexes the legend has switched off. */
  readonly hidden = new Set<number>();
  /** Open panels that map labels should stay clear of. */
  panels: Box[] = [];
  /** Space taken by the labels drawn last, which place names must leave free. */
  labels: Box[] = [];
  /** Index of the satellite a click would pick, which gets a thin ring, or -1. */
  target = -1;
  /** Indexes of the selected satellite and its launch siblings, which stay bright while the rest dim, or null. */
  highlight: { selected: number; siblings: readonly number[] } | null = null;
  private readonly ctx: CanvasRenderingContext2D;
  private catalog: Catalog | null = null;
  /** Satellite indexes grouped by class, in draw order. */
  private groups: Int32Array[] = [];
  /** The space stations, which always have a label. */
  private stations: { id: number; index: number; label: string }[] = [];
  /** Screen positions from the last frame, for hit testing. NaN where a satellite is not drawn. */
  private sx = new Float32Array(0);
  private sy = new Float32Array(0);
  private readonly canvas: HTMLCanvasElement;
  private readonly view: View;

  constructor(canvas: HTMLCanvasElement, view: View) {
    this.canvas = canvas;
    this.view = view;
    this.ctx = canvas.getContext('2d')!;
  }

  setCatalog(catalog: Catalog) {
    this.catalog = catalog;
    this.target = -1;
    this.highlight = null;
    this.groups = CLASSES.map((_, c) => {
      const members: number[] = [];
      for (let i = 0; i < catalog.classes.length; i++) if (catalog.classes[i] === c) members.push(i);
      return Int32Array.from(members);
    });
    this.stations = [...STATIONS].map(([id, label]) => ({ id, index: catalog.ids.indexOf(id), label }));
    this.sx = new Float32Array(catalog.ids.length).fill(NaN);
    this.sy = new Float32Array(catalog.ids.length).fill(NaN);
  }

  draw(frame: { a: Frame; b: Frame; f: number } | null, selected: readonly Selection[], dpr: number) {
    const { ctx, canvas, view, sx, sy } = this;
    const w = Math.round(view.width * dpr);
    const h = Math.round(view.height * dpr);
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    this.labels = [];
    if (!frame || !this.catalog) return;

    for (const selection of selected) this.drawTrack(selection);

    const A = frame.a.positions;
    const B = frame.b.positions;
    const { f } = frame;
    const { projection, centerLon, scale, cx, cy, width, height } = view;
    // Class sizes apply as written at the reference scale. Dots grow slowly as the map gets bigger, and
    // shrink on phones so land stays visible.
    const grow = Math.pow(scale / REFERENCE_SCALE, 0.33);
    const opacity = this.highlight ? DIMMED : 1;

    this.groups.forEach((members, c) => {
      const cls = CLASSES[c];
      const visible = !this.hidden.has(c);
      const size = cls.size * grow;
      const half = size / 2;
      // Squares are quickest and look the same as circles at small sizes; bigger dots are drawn round.
      const round = cls.hollow || cls.size > 2 || size > 2.5;
      ctx.globalAlpha = cls.alpha * opacity;
      ctx.fillStyle = cls.color;
      if (round) ctx.beginPath();
      for (const i of members) {
        if (!visible) {
          sx[i] = NaN;
          continue;
        }
        // Interpolate in Earth-fixed x, y, z, so nothing jumps at the date line or poles.
        const j = i * 3;
        const x = A[j] + (B[j] - A[j]) * f;
        const y = A[j + 1] + (B[j + 1] - A[j + 1]) * f;
        const z = A[j + 2] + (B[j + 2] - A[j + 2]) * f;
        if (!(x * x + y * y + z * z > 0)) {
          sx[i] = NaN;
          continue;
        }
        const phi = geodeticLat(x, y, z);
        let l = Math.atan2(y, x) - centerLon;
        if (l > Math.PI) l -= TWO_PI;
        else if (l < -Math.PI) l += TWO_PI;
        const px = cx + scale * l * xf(projection, phi);
        const py = cy - scale * yf(projection, phi);
        if (px < -8 || px > width + 8 || py < -8 || py > height + 8) {
          sx[i] = NaN;
          continue;
        }
        sx[i] = px;
        sy[i] = py;
        if (round) {
          ctx.moveTo(px + half, py);
          ctx.arc(px, py, half, 0, TWO_PI);
        } else {
          ctx.fillRect(px - half, py - half, size, size);
        }
      }
      if (cls.hollow) {
        ctx.strokeStyle = cls.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (round) {
        ctx.fill();
      }
    });
    if (this.highlight) this.drawHighlight(this.highlight, grow);
    ctx.globalAlpha = 1;
    this.labels = drawGridLabels(ctx, view, this.panels); // above the dots, which would otherwise cover the text

    const isSelected = (id: number) => selected.some((s) => s.id === id);
    for (const { id, index, label } of this.stations) {
      if (index >= 0 && !isSelected(id) && Number.isFinite(sx[index])) this.label(label, sx[index], sy[index], 6);
    }
    if (this.target >= 0 && !isSelected(this.catalog.ids[this.target]) && Number.isFinite(sx[this.target])) {
      ctx.strokeStyle = TEXT;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(sx[this.target], sy[this.target], 6, 0, TWO_PI);
      ctx.stroke();
    }
    for (const selection of selected) {
      if (!selection.position) continue;
      const [px, py] = view.project(...selection.position);
      ctx.fillStyle = CLASSES[selection.classIndex].color;
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = TEXT;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, TWO_PI);
      ctx.stroke();
      this.label(STATIONS.get(selection.id) ?? selection.name, px, py, 12);
    }
  }

  /** Redraws the selected satellite as usual, then its launch siblings large and outlined, over the dimmed dots. */
  private drawHighlight({ selected, siblings }: NonNullable<SatLayer['highlight']>, grow: number) {
    const { ctx, sx, sy } = this;
    const { classes } = this.catalog!;
    const dot = (i: number, size: number) => {
      ctx.fillStyle = CLASSES[classes[i]].color;
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], size / 2, 0, TWO_PI);
      ctx.fill();
    };
    if (Number.isFinite(sx[selected])) {
      ctx.globalAlpha = CLASSES[classes[selected]].alpha;
      dot(selected, CLASSES[classes[selected]].size * grow);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = TEXT;
    ctx.lineWidth = 1;
    for (const i of siblings) {
      if (!Number.isFinite(sx[i])) continue;
      const size = Math.max(SIBLING_SIZE, CLASSES[classes[i]].size * grow);
      dot(i, size);
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], size / 2 + 0.5, 0, TWO_PI);
      ctx.stroke();
    }
  }

  private label(text: string, px: number, py: number, gap: number) {
    const { ctx } = this;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    const { width } = ctx.measureText(text);
    const flip = px + gap + width > this.view.width - 4;
    ctx.textAlign = flip ? 'right' : 'left';
    const x = flip ? px - gap : px + gap;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO;
    ctx.strokeText(text, x, py);
    ctx.fillStyle = TEXT;
    ctx.fillText(text, x, py);
    const [left, right] = flip ? [x - width, px + gap] : [px - gap, x + width];
    this.labels.push({ left, right, top: py - 9, bottom: py + 9 });
  }

  private drawTrack(selection: Selection) {
    const { ctx, view } = this;
    const center = view.centerLon / RAD;
    ctx.strokeStyle = CLASSES[selection.classIndex].color;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    for (const [points, dash] of [
      [selection.back, [4, 4]],
      [selection.ahead, []],
    ] as const) {
      ctx.setLineDash(dash);
      ctx.beginPath();
      for (const seg of splitAtEdge(points, center)) {
        seg.forEach(([lon, lat], i) => {
          const phi = lat * RAD;
          const px = view.cx + view.scale * lon * RAD * xf(view.projection, phi);
          const py = view.cy - view.scale * yf(view.projection, phi);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /** Index of the drawn satellite a click at a screen point would pick, or -1. */
  hit(px: number, py: number, radius: number): number {
    if (!this.catalog) return -1;
    return nearest(this.sx, this.sy, this.catalog.classes, px, py, radius, this.highlight?.siblings);
  }
}
