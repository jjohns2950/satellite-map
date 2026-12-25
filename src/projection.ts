import { wrap180, type LonLat } from './orbit.ts';

export type ProjectionName = 'naturalEarth' | 'equirectangular';

/** Map scale on a 1440 px wide screen at zoom 1. */
export const REFERENCE_SCALE = 257;

const HALF_PI = Math.PI / 2;
const WGS84_A = 6378.137;
const WGS84_E2 = 0.00669437999014;
const WGS84_B = WGS84_A * Math.sqrt(1 - WGS84_E2);
const EP2 = WGS84_E2 / (1 - WGS84_E2);

// Both projections have the form x = lambda * xf(phi), y = yf(phi). The Natural Earth polynomial is
// the one in d3-geo, inlined because it runs for every satellite on every frame.
export function xf(p: ProjectionName, phi: number): number {
  if (p === 'equirectangular') return 1;
  const p2 = phi * phi;
  const p4 = p2 * p2;
  return 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
}

export function yf(p: ProjectionName, phi: number): number {
  if (p === 'equirectangular') return phi;
  const p2 = phi * phi;
  const p4 = p2 * p2;
  return phi * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)));
}

/** Latitude (radians) whose projected y is `y`, clamped to the poles. */
export function phiFromY(p: ProjectionName, y: number): number {
  const top = yf(p, HALF_PI);
  if (y >= top) return HALF_PI;
  if (y <= -top) return -HALF_PI;
  let lo = -HALF_PI;
  let hi = HALF_PI;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (yf(p, mid) < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Geodetic latitude (radians) of an Earth-fixed point by Bowring's formula; exact to well under a metre. */
export function geodeticLat(x: number, y: number, z: number): number {
  const r = Math.sqrt(x * x + y * y);
  const t = (z * WGS84_A) / (r * WGS84_B);
  const c2 = 1 / (1 + t * t);
  const c = Math.sqrt(c2);
  const s = t * c;
  return Math.atan2(z + EP2 * WGS84_B * s * s * s, r - WGS84_E2 * WGS84_A * c2 * c);
}

/**
 * Splits a track where it crosses the map edge, which is the date line when `center` is 0.
 * Both sides get a point exactly on the edge, so no line runs across the map and no gap is left.
 * Returned longitudes are relative to `center`, in [-180, 180].
 */
export function splitAtEdge(points: readonly LonLat[], center = 0): LonLat[][] {
  const out: LonLat[][] = [];
  let seg: LonLat[] = [];
  let prev: LonLat | null = null;
  const flush = () => {
    if (seg.length > 1) out.push(seg);
    seg = [];
  };
  for (const [lon, lat] of points) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      flush();
      prev = null;
      continue;
    }
    let x = wrap180(lon - center);
    if (prev) {
      const d = wrap180(x - prev[0]);
      const unwrapped = prev[0] + d;
      if (Math.abs(unwrapped) > 180) {
        const edge = unwrapped > 0 ? 180 : -180;
        const edgeLat = prev[1] + ((edge - prev[0]) / d) * (lat - prev[1]);
        seg.push([edge, edgeLat]);
        flush();
        seg = [[-edge, edgeLat]];
      } else {
        x = unwrapped; // keeps a point exactly on the edge on the side it arrived from
      }
    }
    seg.push([x, lat]);
    prev = [x, lat];
  }
  flush();
  return out;
}

/** What part of the map is on screen. Lengths are CSS pixels; `centerLon` is radians. */
export class View {
  projection: ProjectionName = 'naturalEarth';
  centerLon = 0;
  zoom = 1;
  /** Zoom of the opening view, which reset() sets. */
  private openZoom = 1;
  cy = 0;
  width = 1;
  height = 1;
  /** Vertical space kept clear for controls when the map fits on screen. */
  top = 0;
  bottom = 0;
  /**
   * What the details panel hides on a phone: height at the bottom, or width at the left when the phone is
   * held sideways, where a notch may also hide some at the right. Unlike `bottom` they do not change the
   * map's size, so opening the panel never rescales it.
   */
  cover = 0;
  left = 0;
  right = 0;
  /** Where the map was before fit() moved it, in degrees, until the user moves it. */
  private before: { zoom: number; lon: number; lat: number } | null = null;
  /** Bumped on every change, so the base map knows when to redraw. */
  version = 0;

  static readonly MAX_ZOOM = 40;
  /** Room above and below the whole map for longitude labels. */
  static readonly PAD_Y = 20;
  static readonly PAD_X = 12;

  get cx() {
    return (this.left + this.width - this.right) / 2;
  }

  /** Scale at which the whole map fits in a space, with room around it. */
  private scaleFor(width: number, height: number) {
    const w = width - 2 * View.PAD_X;
    const h = height - 2 * View.PAD_Y;
    return Math.max(10, Math.min(w / (2 * Math.PI * xf(this.projection, 0)), h / (2 * yf(this.projection, HALF_PI))));
  }

  get fitScale() {
    return this.scaleFor(this.width, this.height - this.top - this.bottom);
  }

  /** Zoom that shows the whole map. Below 1 only while the details leave too little room for it at 1. */
  private get minZoom() {
    return Math.min(1, this.scaleFor(this.clearWidth, this.clearBottom - this.top) / this.fitScale);
  }

  get scale() {
    return this.fitScale * this.zoom;
  }

  /** Zoom at which the map fills most of a tall, narrow screen instead of a thin strip across it. */
  get homeZoom() {
    const h = this.height - this.top - this.bottom - 2 * View.PAD_Y;
    const fill = h / (2 * this.fitScale * yf(this.projection, HALF_PI));
    return fill > 1.4 ? Math.min(fill * 0.9, 2.4) : 1;
  }

  /**
   * Zoom for choosing map detail. The opening view counts as 1 even on a phone, where it is already
   * closer than that, so it never needs a detail file.
   */
  get detailZoom() {
    return this.isZoomedIn ? this.zoom : 1;
  }

  /** Whether the user is closer than the opening view. */
  get isZoomedIn() {
    return this.zoom > this.openZoom * 1.01;
  }

  resize(width: number, height: number, top: number, bottom: number) {
    const lat = phiFromY(this.projection, (this.cy - this.midY) / this.scale);
    const { openZoom, before } = this;
    Object.assign(this, { width, height, top, bottom });
    // The opening view depends on the shape of the screen, so turning a phone changes it.
    this.openZoom = this.homeZoom;
    if (this.zoom === openZoom) this.zoom = this.openZoom;
    if (before?.zoom === openZoom) before.zoom = this.openZoom;
    this.cy = this.midY + this.scale * yf(this.projection, lat);
    this.clamp();
  }

  /** Changes what the details hide, leaving the map where it is unless that would uncover its edge. */
  setCover(cover: number, left = 0, right = 0) {
    // Always leave a usable strip of map, however small the screen.
    const nextCover = Math.max(0, Math.min(cover, this.height - this.top - this.bottom - 64));
    const nextLeft = Math.max(0, Math.min(left, this.width - 64));
    if (nextCover === this.cover && nextLeft === this.left && right === this.right) return;
    // The middle of the map moves over, so turn the globe to keep places where they are.
    const { phi } = this.at(this.cx, this.midY);
    const { cx } = this;
    this.cover = nextCover;
    this.left = nextLeft;
    this.right = right;
    this.centerLon += (this.cx - cx) / (this.scale * xf(this.projection, phi));
    this.clamp();
  }

  /** Lowest point of the map that nothing covers. */
  private get clearBottom() {
    return this.height - this.bottom - this.cover;
  }

  private get clearWidth() {
    return this.width - this.left - this.right;
  }

  private get midY() {
    return (this.top + this.clearBottom) / 2;
  }

  private clamp() {
    this.zoom = Math.min(View.MAX_ZOOM, Math.max(this.minZoom, this.zoom));
    const half = this.scale * yf(this.projection, HALF_PI);
    const lo = this.clearBottom - half;
    const hi = this.top + half;
    this.cy = lo > hi ? this.midY : Math.min(hi, Math.max(lo, this.cy));
    this.centerLon = (wrap180((this.centerLon * 180) / Math.PI) * Math.PI) / 180;
    this.version++;
  }

  /** Screen position of a place given in degrees. */
  project(lonDeg: number, latDeg: number): [x: number, y: number] {
    const lambda = (wrap180(lonDeg - (this.centerLon * 180) / Math.PI) * Math.PI) / 180;
    const phi = (latDeg * Math.PI) / 180;
    return [
      this.cx + this.scale * lambda * xf(this.projection, phi),
      this.cy - this.scale * yf(this.projection, phi),
    ];
  }

  /** Whether a screen point is on the part of the map that nothing covers. */
  isClear(x: number, y: number) {
    return x >= this.left && x <= this.width - this.right && y >= this.top && y <= this.clearBottom;
  }

  /** Whether every one of these places, in degrees, is on the clear part of the map. Skips NaN. */
  shows(places: readonly LonLat[]) {
    return places.every((place) => Number.isNaN(place[0]) || this.isClear(...this.project(...place)));
  }

  /**
   * Moves `center` to the middle of the clear part of the screen, and zooms out as far as it takes to show
   * every one of `places`. Never zooms in. All in degrees; skips NaN. unfit() undoes it.
   */
  fit(places: readonly LonLat[], center: LonLat) {
    const { projection } = this;
    this.before ??= {
      zoom: this.zoom,
      lon: (this.centerLon * 180) / Math.PI,
      lat: (this.at(this.cx, this.midY).phi * 180) / Math.PI,
    };
    let half = 0;
    let [low, high] = [Infinity, -Infinity];
    for (const [lon, lat] of [center, ...places]) {
      if (Number.isNaN(lon)) continue;
      const phi = (lat * Math.PI) / 180;
      half = Math.max(half, ((Math.abs(wrap180(lon - center[0])) * Math.PI) / 180) * xf(projection, phi));
      low = Math.min(low, yf(projection, phi));
      high = Math.max(high, yf(projection, phi));
    }
    const w = this.clearWidth - 2 * View.PAD_X;
    const h = this.clearBottom - this.top - 2 * View.PAD_Y;
    const scale = Math.min(w / (2 * half), h / (high - low));
    this.zoom = Math.max(this.minZoom, Math.min(this.zoom, scale / this.fitScale));
    this.centerLon = (center[0] * Math.PI) / 180;
    this.cy = this.midY + (this.scale * (low + high)) / 2;
    this.clamp();
  }

  /** Puts the map back where it was before fit(), unless the user has moved it since. */
  unfit() {
    if (!this.before) return;
    const { zoom, lon, lat } = this.before;
    this.zoom = zoom;
    this.centerOn(lon, lat);
  }

  /** Moves the map just enough to bring a place, given in degrees, into the clear part of the screen. */
  reveal(lonDeg: number, latDeg: number, margin = 28) {
    const [x, y] = this.project(lonDeg, latDeg);
    const dx = Math.min(this.width - this.right - margin, Math.max(this.left + margin, x)) - x;
    const dy = Math.min(this.clearBottom - margin, Math.max(this.top + margin, y)) - y;
    if (Math.hypot(dx, dy) > 0.01) this.move(dx, dy, x, y);
  }

  /** Longitude relative to the view center, and latitude, under a screen point (radians). */
  private at(px: number, py: number) {
    const phi = phiFromY(this.projection, (this.cy - py) / this.scale);
    return { phi, lambda: (px - this.cx) / (this.scale * xf(this.projection, phi)) };
  }

  /** Moves the point at (px, py) by (dx, dy): sideways turns the globe, so the map wraps. */
  pan(dx: number, dy: number, px = this.cx, py = this.midY) {
    this.before = null;
    this.move(dx, dy, px, py);
  }

  private move(dx: number, dy: number, px: number, py: number) {
    const { phi } = this.at(px, py);
    this.centerLon -= dx / (this.scale * xf(this.projection, phi));
    this.cy += dy;
    this.clamp();
  }

  zoomBy(factor: number, px = this.cx, py = this.midY) {
    this.before = null;
    const before = this.at(px, py);
    this.zoom = Math.min(View.MAX_ZOOM, Math.max(this.minZoom, this.zoom * factor));
    this.cy = py + this.scale * yf(this.projection, before.phi);
    if (Math.abs(before.lambda) <= Math.PI) {
      this.centerLon += before.lambda - (px - this.cx) / (this.scale * xf(this.projection, before.phi));
    }
    this.clamp();
  }

  centerOn(lonDeg: number, latDeg: number) {
    this.before = null;
    this.centerLon = (lonDeg * Math.PI) / 180;
    this.cy = this.midY + this.scale * yf(this.projection, (latDeg * Math.PI) / 180);
    this.clamp();
  }

  reset() {
    this.zoom = this.openZoom = this.homeZoom;
    this.centerOn(0, 0);
  }

  setProjection(p: ProjectionName) {
    const phi = phiFromY(this.projection, (this.cy - this.midY) / this.scale);
    this.projection = p;
    this.cy = this.midY + this.scale * yf(p, phi);
    this.clamp();
  }
}
