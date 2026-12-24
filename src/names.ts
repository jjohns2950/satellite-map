import type { DetailStore } from './detail.ts';
import type { Box } from './graticule.ts';
import { xf, yf, type ProjectionName, type View } from './projection.ts';
import { nameRule, nameStep, type NameKind } from './zoom.ts';

const RAD = Math.PI / 180;
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const HALO = 'rgba(8, 12, 16, 0.72)';

/** Muted, so the satellites drawn above stay the brightest things on the map. */
const STYLES: Record<NameKind, { font: string; color: string; height: number }> = {
  ocean: { font: `italic 13px ${SANS}`, color: '#6f8799', height: 16 },
  sea: { font: `italic 11px ${SANS}`, color: '#6f8799', height: 14 },
  country: { font: `500 12px ${SANS}`, color: '#98a6b2', height: 15 },
  capital: { font: `11px ${SANS}`, color: '#98a6b2', height: 14 },
  city: { font: `11px ${SANS}`, color: '#8b99a5', height: 14 },
};

/** Clear space around each name in pixels, which keeps the map, a phone's above all, from filling with text. */
const GAP = { x: 7, y: 4 };
const PHONE_GAP = { x: 11, y: 7 };
/** Clear space between a name and anything drawn over the map. */
const GAP_OVER = 3;
/** From a city's marker to its name, and the marker's own reach. */
const MARKER_GAP = 6;
const MARKER = 4;

/** Fields as scripts/build-map.mjs writes them; coordinates are hundredths of a degree. */
type CountryRow = [name: string, lon: number, lat: number, min: number, max: number, thousands: number, territory?: number];
type SeaRow = [name: string, lon: number, lat: number, min: number, max: number, ocean?: number];
type CityRow = [name: string, lon: number, lat: number, min: number, thousands: number, capital?: number];
export interface NamesFile {
  countries?: CountryRow[];
  seas?: SeaRow[];
  cities?: CityRow[];
}

export interface Name {
  text: string;
  kind: NameKind;
  /** Degrees. */
  lon: number;
  lat: number;
  /** Natural Earth zoom limits. */
  min: number;
  max: number;
  /** Lower is more important. */
  rank: number;
  /** Settles ties in rank: thousands of people, or 0 for a sea. */
  weight: number;
}

export function readNames({ countries = [], seas = [], cities = [] }: NamesFile): Name[] {
  const at = (lon: number, lat: number) => ({ lon: lon / 100, lat: lat / 100 });
  return [
    // A country outranks the cities in it, though not a big city beside a very small country. A territory
    // ranks below a country, or Hong Kong and Macao would hide Taiwan.
    ...countries.map(([text, lon, lat, min, max, thousands, territory]): Name => {
      const rank = min - (territory ? 1 : 2);
      return { text, kind: 'country', ...at(lon, lat), min, max, rank, weight: thousands };
    }),
    ...seas.map(([text, lon, lat, min, max, ocean]): Name => {
      return { text, kind: ocean ? 'ocean' : 'sea', ...at(lon, lat), min, max, rank: ocean ? -1 : min, weight: 0 };
    }),
    ...cities.map(([text, lon, lat, min, thousands, capital]): Name => {
      const rank = capital ? Math.min(min, 4) : min;
      return { text, kind: capital ? 'capital' : 'city', ...at(lon, lat), min, max: Infinity, rank, weight: thousands };
    }),
  ];
}

export const byImportance = (a: Name, b: Name) => a.rank - b.rank || b.weight - a.weight || (a.text < b.text ? -1 : 1);

/** A name with a place to go. Offsets are pixels from the point it names. */
export interface PlacedName {
  name: Name;
  /** Space taken by the text and any marker. */
  box: Box;
  textX: number;
  textY: number;
}

export interface PlaceOptions {
  projection: ProjectionName;
  /** The smallest map scale the names must fit at. */
  scale: number;
  zoom: number;
  viewWidth: number;
  measure: (text: string, kind: NameKind) => number;
}

/** A placed name as the overlap test needs it. Pixels, with y measured from the equator. */
interface Spot {
  lambda: number;
  /** Width of this row of the map, as a share of the equator's. */
  row: number;
  y: number;
  box: Box;
}

/** Rows of the Natural Earth projection never slide this far past each other within one name's height. */
const MAX_SLIDE = 50;

/**
 * Chooses which names to show at a zoom, for the whole world at once. `names` must be sorted, most
 * important first. The answer does not depend on where the map is centered, so panning never makes a
 * name blink or change sides.
 */
export function placeNames(names: readonly Name[], options: PlaceOptions): PlacedName[] {
  const job = placing(names, options);
  for (;;) {
    const { done, value } = job.next();
    if (done) return value;
  }
}

/** placeNames in short stretches, so it can be spread over several frames. */
function* placing(names: readonly Name[], options: PlaceOptions): Generator<void, PlacedName[]> {
  const { projection, scale, zoom, viewWidth, measure } = options;
  const gap = viewWidth <= 720 ? PHONE_GAP : GAP;
  const placed: PlacedName[] = [];
  /** Placed names filed by the block of the map their point is in: 5 degrees wide and 32 px tall. */
  const COLS = 72;
  const colOf = (lambda: number) => Math.floor((lambda / (2 * Math.PI)) * COLS);
  const pole = scale * yf(projection, Math.PI / 2);
  const rowOf = (y: number) => Math.max(0, Math.floor((y + pole) / 32));
  const blockAt = (col: number, r: number) => r * COLS + (((col % COLS) + COLS) % COLS);
  const blocks = new Array<Spot[] | undefined>((rowOf(pole) + 1) * COLS).fill(undefined);
  /** The farthest any placed name reaches sideways from its point. */
  let longest = 0;
  const mayName = nameRule(zoom);
  let count = 0;

  for (const name of names) {
    if (!mayName(name)) continue;
    if (++count % 100 === 0) yield;
    const phi = name.lat * RAD;
    const lambda = name.lon * RAD;
    const row = xf(projection, phi);
    const y = -scale * yf(projection, phi);
    const width = measure(name.text, name.kind);

    // What each neighbour takes, in pixels from this name's point, with the clear space added.
    const taken: Box[] = [];
    // No name farther off than this can be in the way, whichever position either one takes.
    const farX = Math.min(Math.PI, (MARKER_GAP + width + longest + gap.x + MAX_SLIDE) / (scale * row * 0.9));
    const farY = 2 * (MARKER + STYLES.ocean.height) + gap.y;
    const firstCol = colOf(lambda - farX);
    const lastCol = Math.min(colOf(lambda + farX), firstCol + COLS - 1);
    const lastRow = Math.min(rowOf(y + farY), rowOf(pole));
    for (let r = rowOf(y - farY); r <= lastRow; r++) {
      for (let col = firstCol; col <= lastCol; col++) {
        const block = blocks[blockAt(col, r)];
        if (!block) continue;
        for (const other of block) {
          let turn = other.lambda - lambda;
          if (turn > Math.PI) turn -= 2 * Math.PI;
          else if (turn < -Math.PI) turn += 2 * Math.PI;
          const dx = turn * scale * ((row + other.row) / 2);
          const dy = other.y - y;
          // Rows of the Natural Earth projection slide past each other as the map pans. Allow for the most
          // they can move while both names are on screen.
          const swing = Math.min(Math.PI * scale, (viewWidth / 2 + 150) / Math.min(row, other.row));
          const spare = gap.x + swing * Math.abs(row - other.row);
          const left = dx + other.box.left - spare;
          const right = dx + other.box.right + spare;
          if (left > MARKER_GAP + width || right < -MARKER_GAP - width) continue;
          taken.push({ left, right, top: dy + other.box.top - gap.y, bottom: dy + other.box.bottom + gap.y });
        }
      }
    }
    let p: PlacedName | null = null;
    for (let choice = 0; choice < (isCity(name) ? 4 : 1); choice++) {
      const option = position(name, width, choice);
      if (taken.some((t) => overlaps(option.box, t, 0))) continue;
      p = option;
      break;
    }
    if (!p) continue;
    placed.push(p);
    longest = Math.max(longest, -p.box.left, p.box.right);
    const key = blockAt(colOf(lambda), rowOf(y));
    const spot = { lambda, row, y, box: p.box };
    const block = blocks[key];
    if (block) block.push(spot);
    else blocks[key] = [spot];
  }
  return placed;
}

const isCity = ({ kind }: Name) => kind === 'city' || kind === 'capital';

/** Where a name may go: a city's right of its marker, then left, above or below; any other's centered. */
function position(name: Name, width: number, choice: number): PlacedName {
  const half = width / 2;
  const h = STYLES[name.kind].height / 2;
  if (!isCity(name)) return { name, textX: -half, textY: 0, box: { left: -half, right: half, top: -h, bottom: h } };
  if (choice === 0) {
    return { name, textX: MARKER_GAP, textY: 0, box: { left: -MARKER, right: MARKER_GAP + width, top: -h, bottom: h } };
  }
  if (choice === 1) {
    const left = -MARKER_GAP - width;
    return { name, textX: left, textY: 0, box: { left, right: MARKER, top: -h, bottom: h } };
  }
  const rise = MARKER + h;
  const box = choice === 2 ? { top: -rise - h, bottom: MARKER } : { top: -MARKER, bottom: rise + h };
  return { name, textX: -half, textY: choice === 2 ? -rise : rise, box: { left: -half, right: half, ...box } };
}

const overlaps = (a: Box, b: Box, gap: number) =>
  a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;

/** Time per frame for choosing names. */
const BUDGET_MS = 3;

/** Names of countries, seas and cities. The base map draws them, so they lie under the satellites. */
export class NameLayer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly view: View;
  private readonly detail: DetailStore;
  /** Width of each character by kind of name. Adding these up is far quicker than measuring thousands of names. */
  private readonly widths = new Map<string, number>();
  /** Choices already made, by zoom step, for one screen size, projection and set of files. */
  private readonly chosen = new Map<number, PlacedName[]>();
  private chosenLayout = '';
  private chosenVersion = -1;
  /** The choice on screen, which stays up while the next one is worked out. */
  private current: { step: number; names: PlacedName[] } | null = null;
  private job: { step: number; run: Generator<void, PlacedName[]> } | null = null;
  private visible: PlacedName[] = [];

  constructor(ctx: CanvasRenderingContext2D, view: View, detail: DetailStore) {
    this.ctx = ctx;
    this.view = view;
    this.detail = detail;
  }

  private readonly measure = (text: string, kind: NameKind) => {
    let total = 0;
    for (const character of text) {
      const key = kind + character;
      let width = this.widths.get(key);
      if (width === undefined) {
        this.ctx.font = STYLES[kind].font;
        this.widths.set(key, (width = this.ctx.measureText(character).width));
      }
      total += width;
    }
    return total;
  };

  /** Whether names are still being chosen, so the map must keep drawing until they are. */
  get isBusy() {
    return this.job !== null;
  }

  private choose(): PlacedName[] {
    const { view, detail, chosen } = this;
    const { projection, fitScale, width: viewWidth } = view;
    const step = nameStep(view.detailZoom);
    const layout = [projection, fitScale, viewWidth].join();
    if (layout !== this.chosenLayout || detail.version !== this.chosenVersion) {
      chosen.clear();
      this.job = null;
      if (layout !== this.chosenLayout) this.current = null;
    }
    this.chosenLayout = layout;
    this.chosenVersion = detail.version;
    if (step === null || detail.names.length === 0) {
      this.job = this.current = null;
      return [];
    }
    let names = chosen.get(step);
    if (!names) {
      if (this.job?.step !== step) {
        const options = { projection, scale: fitScale * step, zoom: step, viewWidth, measure: this.measure };
        this.job = { step, run: placing(detail.names, options) };
      }
      // Names chosen for this zoom or a wider one still fit, so they can stay up for a few frames. Names
      // chosen for a closer one would now overlap, so then the work is done at once.
      const canWait = this.current !== null && this.current.step <= step;
      const deadline = performance.now() + BUDGET_MS;
      while (!names && !(canWait && performance.now() > deadline)) {
        const { done, value } = this.job.run.next();
        if (done) chosen.set(step, (names = value));
      }
      if (!names) return this.current!.names;
    }
    this.job = null;
    this.current = { step, names };
    return names;
  }

  /** Works out which names to show. `over` lists what is drawn above the map. Returns whether they changed. */
  update(over: readonly Box[]): boolean {
    const { view } = this;
    const before = this.visible;
    this.visible = this.choose().filter(({ name, box }) => {
      const [x, y] = view.project(name.lon, name.lat);
      const at = { left: x + box.left, right: x + box.right, top: y + box.top, bottom: y + box.bottom };
      const onScreen = at.right > 0 && at.left < view.width && at.bottom > 0 && at.top < view.height;
      return onScreen && !over.some((o) => overlaps(at, o, GAP_OVER));
    });
    return this.visible.length !== before.length || this.visible.some((p, i) => p !== before[i]);
  }

  draw(dpr: number) {
    const { ctx, view } = this;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    for (const { name, textX, textY } of this.visible) {
      // Whole device pixels keep the text sharp, and each marker fixed beside its name.
      const [x, y] = view.project(name.lon, name.lat).map((v) => Math.round(v * dpr) / dpr);
      const { font, color } = STYLES[name.kind];
      ctx.font = font;
      ctx.strokeStyle = HALO;
      ctx.strokeText(name.text, x + textX, y + textY);
      ctx.fillStyle = color;
      ctx.fillText(name.text, x + textX, y + textY);
      if (isCity(name)) this.mark(x, y, name.kind === 'capital');
    }
  }

  /** Small gray squares, hollow for a capital, so a city is not taken for a satellite. */
  private mark(x: number, y: number, capital: boolean) {
    const { ctx } = this;
    const r = capital ? 2.5 : 1.5;
    ctx.fillStyle = HALO;
    ctx.fillRect(x - r - 1, y - r - 1, 2 * r + 2, 2 * r + 2);
    ctx.fillStyle = STYLES[capital ? 'capital' : 'city'].color;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    if (!capital) return;
    ctx.fillStyle = '#080c10';
    ctx.fillRect(x - r + 1, y - r + 1, 2 * r - 2, 2 * r - 2);
  }
}
