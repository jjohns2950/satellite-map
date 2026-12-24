// Builds the map detail files in src/detail from Natural Earth (public domain).
// Coastlines come from the installed world-atlas package, everything else from the pinned release below.
// Run it again only to change what the map shows: `npm run build-map`.
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { geoArea, geoEquirectangular, geoStream } from 'd3-geo';
import { feature } from 'topojson-client';

/** Natural Earth v5.1.2. */
const COMMIT = 'f1890d9f152c896d250a77557a5751a93d494776';
const SOURCE = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${COMMIT}/geojson/`;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE = join(ROOT, 'node_modules/.cache/natural-earth', COMMIT);
const OUT = join(ROOT, 'src/detail');

/** Coordinates are stored as whole hundredths of a degree. */
const UNITS = 100;
/** Side of the square pieces that layers are cut into, in degrees. The map draws only the pieces in view. */
const CELL = 10;
/** Filled pieces overlap by this many units, so no seam shows between them. */
const OVERLAP = 2;
/** Points closer than this many units to the line between their neighbours are dropped. */
const TOLERANCE = 0.5;
/** The map never gets big enough to show lines with a higher Natural Earth min_zoom than this. */
const MAX_LINE_ZOOM = 8;

/** @typedef {[x: number, y: number]} Point */
/** @typedef {{ min: number, dashed: boolean, line: Point[] }} Line */
/** @typedef {{ min: number, rings: Point[][] }} Area */

// ---------------------------------------------------------------- input

async function download(/** @type {string} */ name) {
  const file = join(CACHE, `${name}.geojson`);
  const cached = await access(file).then(
    () => true,
    () => false,
  );
  if (!cached) {
    const response = await fetch(`${SOURCE}${name}.geojson`);
    if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, await response.text());
  }
  /** @type {import('geojson').FeatureCollection<any, any>} */
  const collection = JSON.parse(await readFile(file, 'utf8'));
  return collection.features.filter((f) => f.geometry);
}

/** Land as flat polygons cut at the date line, which world-atlas stores as one outline around the globe. */
async function land(/** @type {'50m' | '10m'} */ size) {
  const topology = JSON.parse(await readFile(join(ROOT, `node_modules/world-atlas/land-${size}.json`), 'utf8'));
  /** @type {Area[]} */
  const areas = [];
  /** @type {Point[]} */
  let ring = [];
  const flat = geoEquirectangular()
    .scale(180 / Math.PI)
    .translate([0, 0])
    .precision(0);
  const sink = flat.stream({
    point: (x, y) => ring.push([x, -y]),
    lineStart: () => (ring = []),
    lineEnd: () => areas[areas.length - 1].rings.push([...ring, ring[0]]), // d3 leaves rings open
    polygonStart: () => areas.push({ min: 0, rings: [] }),
    polygonEnd() {},
  });
  for (const { geometry } of /** @type {any} */ (feature(topology, topology.objects.land)).features) {
    for (const coordinates of polygonsOf(geometry)) {
      /** @type {import('geojson').Polygon} */
      const polygon = { type: 'Polygon', coordinates };
      // Rounding in world-atlas turns a few specks in the Maldives inside out, into the whole globe but a speck.
      if (geoArea(polygon) < 2 * Math.PI) geoStream(polygon, sink);
    }
  }
  return areas;
}

/** @returns {Point[][]} */
const linesOf = (/** @type {any} */ geometry) =>
  geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
/** Each polygon with its holes. @returns {Point[][][]} */
const polygonsOf = (/** @type {any} */ geometry) =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

// ---------------------------------------------------------------- geometry

const toUnits = (/** @type {Point[]} */ points) =>
  points.map(([x, y]) => /** @type {Point} */ ([Math.round(x * UNITS) || 0, Math.round(y * UNITS) || 0]));

/** Drops repeated points, and points that make no visible difference (Douglas-Peucker). */
function simplify(/** @type {Point[]} */ points) {
  const p = points.filter(([x, y], i) => i === 0 || x !== points[i - 1][0] || y !== points[i - 1][1]);
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  for (let range = stack.pop(); range; range = stack.pop()) {
    const [a, b] = range;
    const [ax, ay] = p[a];
    const dx = p[b][0] - ax;
    const dy = p[b][1] - ay;
    const length = Math.hypot(dx, dy);
    let far = -1;
    let most = TOLERANCE;
    for (let i = a + 1; i < b; i++) {
      const ex = p[i][0] - ax;
      const ey = p[i][1] - ay;
      // A ring starts and ends at one point, so distance to a line means nothing there.
      const away = length === 0 ? Math.hypot(ex, ey) : Math.abs(ex * dy - ey * dx) / length;
      if (away > most) {
        most = away;
        far = i;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push([a, far], [far, b]);
  }
  return p.filter((_, i) => keep[i]);
}

/**
 * Keeps the part of a polygon on one side of x = at (axis 0) or y = at (axis 1). Where the cut leaves
 * separate parts they become separate rings. Joining them by a line along the cut, as simpler methods
 * do, shows on the map as a faint streak.
 * @returns {Point[][]}
 */
function cutPolygon(/** @type {Point[][]} */ rings, /** @type {0 | 1} */ axis, /** @type {number} */ at, /** @type {1 | -1} */ side) {
  const inside = (/** @type {Point} */ p) => (p[axis] - at) * side >= 0;
  /** @type {Point[][]} */
  const out = [];
  /** Stretches of outline on the wanted side, each from one crossing to another. @type {Point[][]} */
  const chains = [];
  for (const ring of rings) {
    const start = ring.findIndex((p, i) => inside(p) && !inside(ring[(i + ring.length - 1) % ring.length]));
    if (start < 0) {
      if (inside(ring[0])) out.push(ring);
      continue;
    }
    /** @type {Point[]} */
    let chain = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[(start + i) % ring.length];
      const before = ring[(start + i + ring.length - 1) % ring.length];
      const after = ring[(start + i + 1) % ring.length];
      if (!inside(p)) continue;
      if (!inside(before)) chain = [crossing(before, p, axis, at)];
      chain.push(p);
      if (!inside(after)) chains.push([...chain, crossing(p, after, axis, at)]);
    }
  }
  // Going along the cut, every other gap between crossings is inside the polygon. Join chains across those.
  const ends = chains
    .flatMap((chain, c) => [
      { c, enters: true, v: chain[0][1 - axis] },
      { c, enters: false, v: /** @type {Point} */ (chain.at(-1))[1 - axis] },
    ])
    .sort((p, q) => p.v - q.v || p.c - q.c);
  const next = chains.map((_, c) => {
    const partner = ends[ends.findIndex((e) => e.c === c && !e.enters) ^ 1];
    return partner.enters ? partner.c : c;
  });
  const used = chains.map(() => false);
  for (let c = 0; c < chains.length; c++) {
    /** @type {Point[]} */
    const joined = [];
    for (let k = c; !used[k]; k = next[k]) {
      used[k] = true;
      joined.push(...chains[k]);
    }
    if (joined.length > 0) out.push(joined);
  }
  return out;
}

/** @returns {Point} */
function crossing(/** @type {Point} */ a, /** @type {Point} */ b, /** @type {0 | 1} */ axis, /** @type {number} */ at) {
  const other = Math.round(a[1 - axis] + ((at - a[axis]) / (b[axis] - a[axis])) * (b[1 - axis] - a[1 - axis]));
  return axis === 0 ? [at, other] : [other, at];
}

const area = (/** @type {Point[]} */ ring) =>
  ring.reduce((sum, [x, y], i) => {
    const [px, py] = ring[(i + ring.length - 1) % ring.length];
    return sum + px * y - x * py;
  }, 0) / 2;

const size = CELL * UNITS;
const COLS = 360 / CELL;
const ROWS = 180 / CELL;
const west = (/** @type {number} */ col) => col * size - 180 * UNITS;
const south = (/** @type {number} */ row) => row * size - 90 * UNITS;
const cellOf = (/** @type {number} */ v, /** @type {number} */ start, /** @type {number} */ count) =>
  Math.min(count - 1, Math.max(0, Math.floor((v - start) / size)));

/** Collects pieces by cell and min_zoom. */
class Pieces {
  /** Keyed by row, column, min_zoom and dash. @type {Map<string, { col: number, row: number, min: number, dashed: boolean, parts: Point[][] }>} */
  cells = new Map();

  add(/** @type {number} */ col, /** @type {number} */ row, /** @type {number} */ min, /** @type {boolean} */ dashed, /** @type {Point[]} */ part) {
    const key = [row, col, min, dashed].join();
    const cell = this.cells.get(key) ?? { col, row, min, dashed, parts: [] };
    this.cells.set(key, cell);
    cell.parts.push(part);
  }

  /** Whether a filled layer with a single min_zoom of 0 covers a point given in degrees. */
  covers(/** @type {Point} */ at) {
    const [p] = toUnits([at]);
    const cell = this.cells.get([cellOf(p[1], south(0), ROWS), cellOf(p[0], west(0), COLS), 0, false].join());
    return cell !== undefined && isIn(p, cell.parts);
  }

  /** `[column, row, min_zoom, outlines]`, plus 1 for a dashed line. */
  toJSON() {
    return [...this.cells.values()]
      .sort((a, b) => a.min - b.min || a.row - b.row || a.col - b.col || Number(a.dashed) - Number(b.dashed))
      .map(({ col, row, min, dashed, parts }) => [
        col,
        row,
        min,
        parts.map((part) => encode(part, west(col), south(row))).join(' '),
        ...(dashed ? [1] : []),
      ]);
  }
}

function cutAreas(/** @type {Area[]} */ areas) {
  const pieces = new Pieces();
  for (const { min, rings: raw } of areas) {
    // Rings close on themselves, so the repeated last point is dropped.
    const rings = raw.map((ring) => simplify(toUnits(ring)).slice(0, -1)).filter((ring) => ring.length >= 3);
    if (rings.length === 0) continue;
    const [x0, x1, y0, y1] = extent(rings.flat());
    const [c0, c1] = [cellOf(x0 - OVERLAP, west(0), COLS), cellOf(x1 + OVERLAP, west(0), COLS)];
    const [r0, r1] = [cellOf(y0 - OVERLAP, south(0), ROWS), cellOf(y1 + OVERLAP, south(0), ROWS)];
    for (let col = c0; col <= c1; col++) {
      const strip = cutPolygon(cutPolygon(rings, 0, west(col) - OVERLAP, 1), 0, west(col + 1) + OVERLAP, -1);
      for (let row = r0; row <= r1; row++) {
        const parts = cutPolygon(cutPolygon(strip, 1, south(row) - OVERLAP, 1), 1, south(row + 1) + OVERLAP, -1);
        for (const part of parts) {
          const clean = part.filter((p, i) => {
            const q = part[(i + part.length - 1) % part.length];
            return p[0] !== q[0] || p[1] !== q[1];
          });
          if (clean.length >= 3 && area(clean) !== 0) pieces.add(col, row, min, false, clean);
        }
      }
    }
  }
  return pieces;
}

/** Joins lines that meet end to end. Natural Earth splits borders into many two-point fragments. */
function joinLines(/** @type {Point[][]} */ lines) {
  /** Lines by the points where they end. @type {Map<string, Set<Point[]>>} */
  const ends = new Map();
  const at = (/** @type {Point} */ p) => {
    const key = p.join();
    const found = ends.get(key) ?? new Set();
    ends.set(key, found);
    return found;
  };
  const tips = (/** @type {Point[]} */ line) => [line[0], line[line.length - 1]];
  for (const line of lines) for (const tip of tips(line)) at(tip).add(line);
  const done = new Set();
  /** @type {Point[][]} */
  const out = [];
  for (const first of lines) {
    if (done.has(first)) continue;
    done.add(first);
    let joined = first;
    // Grow from the end, turn the line around, then grow from what was the start. Stop at any junction.
    for (let turn = 0; turn < 2; turn++) {
      for (;;) {
        const tip = joined[joined.length - 1];
        const meeting = [...at(tip)];
        const next = meeting.find((line) => !done.has(line));
        if (meeting.length !== 2 || !next) break;
        done.add(next);
        const onward = next[0].join() === tip.join() ? next : next.toReversed();
        joined = [...joined, ...onward.slice(1)];
      }
      joined = joined.toReversed();
    }
    out.push(joined);
  }
  return out;
}

function cutLines(/** @type {Line[]} */ lines) {
  const pieces = new Pieces();
  const groups = Map.groupBy(lines, ({ min, dashed }) => `${min} ${dashed}`);
  const joined = [...groups.values()].flatMap((group) =>
    joinLines(group.map(({ line }) => toUnits(line))).map((line) => ({ ...group[0], line })),
  );
  for (const { min, dashed, line } of joined) {
    const points = simplify(line);
    /** @type {Point[]} */
    let part = [];
    let at = [-1, -1];
    const flush = () => {
      if (part.length > 1) pieces.add(at[0], at[1], min, dashed, part);
    };
    for (let i = 1; i < points.length; i++) {
      // Split the segment at every cell edge it crosses, then file each bit under the cell it lies in.
      const a = points[i - 1];
      const b = points[i];
      const cuts = [a, b];
      for (const axis of /** @type {const} */ ([0, 1])) {
        const start = axis === 0 ? west(0) : south(0);
        const [lo, hi] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
        for (let edge = start + Math.ceil((lo - start) / size) * size; edge <= hi; edge += size) {
          if (edge > lo && edge < hi) cuts.push(crossing(a, b, axis, edge));
        }
      }
      const along = (/** @type {Point} */ p) => (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
      cuts.sort((p, q) => along(p) - along(q));
      for (let j = 1; j < cuts.length; j++) {
        const [p, q] = [cuts[j - 1], cuts[j]];
        if (p[0] === q[0] && p[1] === q[1]) continue;
        const cell = [cellOf((p[0] + q[0]) / 2, west(0), COLS), cellOf((p[1] + q[1]) / 2, south(0), ROWS)];
        if (cell[0] !== at[0] || cell[1] !== at[1]) {
          flush();
          at = cell;
          part = [p];
        }
        part.push(q);
      }
    }
    flush();
  }
  return pieces;
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Steps between points as base-64 variable-length numbers, the scheme source maps use. */
function encode(/** @type {Point[]} */ points, /** @type {number} */ x0, /** @type {number} */ y0) {
  let out = '';
  let [x, y] = [x0, y0];
  for (const [px, py] of points) {
    for (const step of [px - x, py - y]) {
      let v = step < 0 ? (-step << 1) | 1 : step << 1;
      do {
        const digit = v & 31;
        v >>>= 5;
        out += DIGITS[v > 0 ? digit | 32 : digit];
      } while (v > 0);
    }
    [x, y] = [px, py];
  }
  return out;
}

// ---------------------------------------------------------------- layers

const lakes = async (/** @type {string} */ name) =>
  cutAreas(
    (await download(name)).flatMap((f) => polygonsOf(f.geometry).map((rings) => ({ min: f.properties.min_zoom, rings }))),
  );

/** Lines whose course is not agreed are drawn dashed. */
const UNSETTLED = /disputed|line of control|indefinite|indeterminant|unrecognized/i;

const lines = async (/** @type {string} */ name) =>
  cutLines(
    (await download(name)).flatMap((f) => {
      const min = f.properties.min_zoom ?? f.properties.MIN_ZOOM ?? 0;
      if (min > MAX_LINE_ZOOM) return [];
      const dashed = UNSETTLED.test(f.properties.featurecla ?? f.properties.FEATURECLA);
      return linesOf(f.geometry).map((line) => ({ min, dashed, line }));
    }),
  );

const hundredths = (/** @type {number} */ v) => Math.round(v * UNITS) || 0;

/** With no ISO status, these are disputed reefs, a buffer zone and leased bases, not countries. */
const NOT_COUNTRIES = new Set(['Indeterminate', 'Lease']);

/**
 * `[name, longitude, latitude, first zoom, last zoom, population in thousands]`, plus 1 for a territory
 * of another country. Coordinates are in hundredths of a degree.
 */
async function countries() {
  return (await download('ne_10m_admin_0_countries'))
    .filter(({ properties: p }) => !(NOT_COUNTRIES.has(p.TYPE) && p.FCLASS_ISO === 'Unrecognized'))
    .map(({ properties: p }) => {
      const at = [hundredths(p.LABEL_X), hundredths(p.LABEL_Y)];
      const row = [p.NAME, ...at, p.MIN_LABEL, p.MAX_LABEL, Math.round(Math.max(0, p.POP_EST) / 1000)];
      const territory = p.TYPE === 'Dependency' || (p.TYPE === 'Country' && p.FCLASS_ISO === 'Admin-0 dependency');
      return territory ? [...row, 1] : row;
    })
    .sort(byZoomThenName);
}

const byZoomThenName = (/** @type {any[]} */ a, /** @type {any[]} */ b) => a[3] - b[3] || (a[0] < b[0] ? -1 : 1);

const WATER = new Set(['ocean', 'sea', 'bay', 'gulf', 'strait', 'channel', 'sound', 'fjord']);
/** Natural Earth writes these two oceans in capitals, and one name with a typing error. */
const RENAMED = /** @type {Record<string, string>} */ ({
  'INDIAN OCEAN': 'Indian Ocean',
  'SOUTHERN OCEAN': 'Southern Ocean',
  'Prince ALbert Sound': 'Prince Albert Sound',
});

/** Natural Earth's outline of this one is a speck on the tip of Taiwan. */
const MOVED = /** @type {Record<string, Point>} */ ({ 'Luzon Strait': [120.9, 20.6] });

/** `[name, longitude, latitude, first zoom, last zoom]`, plus 1 for an ocean. */
async function seas(/** @type {Pieces} */ land) {
  return (await download('ne_10m_geography_marine_polys'))
    .filter(({ properties: p }) => p.name && WATER.has(p.featurecla))
    .flatMap(({ properties: p, geometry }) => {
      const at = MOVED[p.name] ?? roomiestPoint(geometry, land);
      if (!at) {
        console.log(`Left out ${p.name}: its outline is all on land`);
        return [];
      }
      const row = [RENAMED[p.name] ?? p.name, hundredths(at[0]), hundredths(at[1]), p.min_label, p.max_label];
      return [p.featurecla === 'ocean' ? [...row, 1] : row];
    })
    .sort(byZoomThenName);
}

/**
 * Natural Earth has no label points for seas. This finds the place farthest from any shore, counting
 * sideways distance as a third, because names are much wider than they are tall. Outlines ignore
 * small islands, so points on land are ruled out separately. Null if no point is left.
 */
function roomiestPoint(/** @type {any} */ geometry, /** @type {Pieces} */ land) {
  let best = { room: 0, at: /** @type {Point | null} */ (null) };
  for (const rings of polygonsOf(geometry)) {
    let [x0, x1, y0, y1] = extent(rings[0]);
    for (let pass = 0; pass < 4; pass++) {
      const [dx, dy] = [(x1 - x0) / 24, (y1 - y0) / 24];
      let found = best;
      for (let i = 0; i <= 24; i++) {
        for (let j = 0; j <= 24; j++) {
          const at = /** @type {Point} */ ([x0 + i * dx, y0 + j * dy]);
          const room = roomAt(at, rings, found.room);
          if (room > found.room && !land.covers(at)) found = { room, at };
        }
      }
      best = found;
      if (!best.at) break;
      [x0, x1, y0, y1] = [best.at[0] - dx, best.at[0] + dx, best.at[1] - dy, best.at[1] + dy];
    }
  }
  return best.at;
}

function extent(/** @type {Point[]} */ points) {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, x1, y0, y1];
}

/** Whether a point is inside a polygon and outside its holes. */
const isIn = (/** @type {Point} */ [x, y], /** @type {Point[][]} */ rings) =>
  rings.reduce((inside, ring) => inside !== isInside(x, y, ring), false);

function isInside(/** @type {number} */ x, /** @type {number} */ y, /** @type {Point[]} */ ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j];
    const [bx, by] = ring[i];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/** Distance to the nearest shore, or 0 outside the sea or once it is known to be no more than `enough`. */
function roomAt(/** @type {Point} */ [x, y], /** @type {Point[][]} */ rings, /** @type {number} */ enough) {
  const squash = Math.cos((y * Math.PI) / 180) / 3;
  let least = Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      const [px, py, qx, qy] = [(ax - x) * squash, ay - y, (bx - ax) * squash, by - ay];
      const t = Math.min(1, Math.max(0, -(px * qx + py * qy) / (qx * qx + qy * qy || 1)));
      least = Math.min(least, Math.hypot(px + t * qx, py + t * qy));
      if (least <= enough) return 0;
    }
  }
  return isIn([x, y], rings) ? least : 0;
}

/** `[name, longitude, latitude, min_zoom, population in thousands]`, plus 1 for a national capital. */
async function cities() {
  return (await download('ne_10m_populated_places_simple'))
    .map(({ properties: p, geometry }) => {
      const [x, y] = geometry.coordinates;
      const row = [p.name.replace(/\s+/g, ' ').trim(), hundredths(x), hundredths(y), p.min_zoom, Math.round(p.pop_max / 1000)];
      return p.adm0cap === 1 ? [...row, 1] : row;
    })
    .sort((a, b) => a[3] - b[3] || b[4] - a[4] || (a[0] < b[0] ? -1 : 1));
}

// ---------------------------------------------------------------- output

/** One line per row, so a rebuild shows a readable diff. */
const table = (/** @type {unknown[]} */ rows) => `[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]`;

async function save(/** @type {string} */ name, /** @type {Record<string, any>} */ layers) {
  const body = Object.entries(layers).map(([key, rows]) => `"${key}":${table(rows.toJSON?.() ?? rows)}`);
  const text = `{${body.join(',\n')}}\n`;
  await writeFile(join(OUT, `${name}.json`), text);
  console.log(`${name}.json  ${Math.round(text.length / 1024)} KB`);
}

await mkdir(OUT, { recursive: true });
await save('map-2x', {
  land: cutAreas(await land('50m')),
  lakes: await lakes('ne_50m_lakes'),
  borders: await lines('ne_50m_admin_0_boundary_lines_land'),
});
const fineLand = cutAreas(await land('10m'));
await save('map-10x', {
  land: fineLand,
  lakes: await lakes('ne_10m_lakes'),
  borders: await lines('ne_10m_admin_0_boundary_lines_land'),
  states: await lines('ne_10m_admin_1_states_provinces_lines'),
  rivers: await lines('ne_10m_rivers_lake_centerlines'),
});
await save('names-2x', { countries: await countries(), seas: await seas(fineLand) });

// Each file holds only the cities that its zoom adds; see cityZoom in src/zoom.ts.
const all = await cities();
const isLarge = (/** @type {any[]} */ c) => c[3] <= 4 || c[5] === 1;
await save('names-5x', { cities: all.filter(isLarge) });
await save('names-10x', { cities: all.filter((c) => !isLarge(c) && c[3] <= 6.1) });
await save('names-20x', { cities: all.filter((c) => !isLarge(c) && c[3] > 6.1) });
