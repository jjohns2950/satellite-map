import map10x from './detail/map-10x.json?url';
import map2x from './detail/map-2x.json?url';
import names10x from './detail/names-10x.json?url';
import names20x from './detail/names-20x.json?url';
import names2x from './detail/names-2x.json?url';
import names5x from './detail/names-5x.json?url';
import { byImportance, readNames, type Name, type NamesFile } from './names.ts';
import { readCells, type Cell, type CellRow } from './cells.ts';
import type { DetailFile } from './zoom.ts';

const URLS: Record<DetailFile, string> = {
  'map-2x': map2x,
  'map-10x': map10x,
  'names-2x': names2x,
  'names-5x': names5x,
  'names-10x': names10x,
  'names-20x': names20x,
};
const RETRY_MS = 30_000;

type MapFile = Extract<DetailFile, `map-${string}`>;
type Layer = 'land' | 'lakes' | 'borders' | 'states' | 'rivers';
export type MapDetail = Partial<Record<Layer, Cell[]>>;

/**
 * The detail files, each downloaded the first time it is wanted. A file that fails is left out, so the
 * map stays as it was, and is tried again after 30 seconds if it is still wanted.
 */
export class DetailStore {
  /** Bumped when a file arrives, so the map knows to redraw. */
  version = 0;
  /** Every place name loaded so far, most important first. */
  names: Name[] = [];
  private readonly maps = new Map<MapFile, MapDetail>();
  /** Files asked for, with the time a failed one may be tried again. */
  private readonly retryAt = new Map<DetailFile, number>();
  private readonly load: (url: string) => Promise<unknown>;

  constructor(load: (url: string) => Promise<unknown> = loadJson) {
    this.load = load;
  }

  want(files: readonly DetailFile[], now = performance.now()) {
    for (const file of files) {
      if (now < (this.retryAt.get(file) ?? -Infinity)) continue;
      this.retryAt.set(file, Infinity);
      this.load(URLS[file])
        .then((data) => this.add(file, data))
        .catch(() => this.retryAt.set(file, performance.now() + RETRY_MS));
    }
  }

  private add(file: DetailFile, data: unknown) {
    if (file === 'map-2x' || file === 'map-10x') {
      const layers = Object.entries(data as Record<Layer, CellRow[]>);
      this.maps.set(file, Object.fromEntries(layers.map(([layer, rows]) => [layer, readCells(rows)])));
    } else {
      this.names = [...this.names, ...readNames(data as NamesFile)].sort(byImportance);
    }
    this.version++;
  }

  /** The finest of the wanted maps that has arrived, or null. */
  map(files: readonly DetailFile[]): MapDetail | null {
    const file = files.findLast((f): f is MapFile => this.maps.has(f as MapFile));
    return file ? this.maps.get(file)! : null;
  }
}

async function loadJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
