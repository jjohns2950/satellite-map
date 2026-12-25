import type { Catalog, FromWorker, ToWorker } from './protocol.ts';

export interface Frame {
  time: number;
  positions: Float32Array<ArrayBuffer>;
  counts: number[];
  dropped: number;
}

/**
 * Keeps the worker one or two updates ahead of the map clock: one propagation per real second,
 * so the map time between updates is `speed` seconds.
 */
export class PositionFeed {
  private frames: Frame[] = [];
  private spare: ArrayBuffer[] = [];
  private gen = 0;
  private lastRequested = NaN;
  private stepMs = 1000;
  private ready = false;
  private readonly post: (message: ToWorker, transfer?: Transferable[]) => void;

  constructor(post: (message: ToWorker, transfer?: Transferable[]) => void) {
    this.post = post;
  }

  /** Drops queued work and starts again from `now`. The current picture stays up until new data arrives. */
  restart(now: number, speed: number) {
    this.ready = true;
    this.gen++;
    this.stepMs = speed * 1000;
    this.lastRequested = now - this.stepMs;
    this.fill(now);
  }

  /** New orbital data: old frames describe a different list of satellites, so they must go. */
  clear() {
    this.gen++;
    this.frames = [];
    this.spare = [];
    this.ready = false;
  }

  private fill(now: number) {
    while (this.lastRequested < now + 1.5 * this.stepMs) {
      this.lastRequested += this.stepMs;
      const buffer = this.spare.pop();
      this.post({ type: 'propagate', gen: this.gen, time: this.lastRequested, buffer }, buffer ? [buffer] : []);
    }
  }

  receive(message: Extract<FromWorker, { type: 'frame' }>) {
    if (message.gen !== this.gen) return;
    // The first frame after a restart replaces whatever was showing.
    const last = this.frames.at(-1);
    if (last && message.time - last.time !== this.stepMs) this.recycle(this.frames.length);
    this.frames.push(message);
  }

  private recycle(count: number) {
    for (const f of this.frames.splice(0, count)) if (this.spare.length < 3) this.spare.push(f.positions.buffer);
  }

  /** The two frames either side of `now` and how far between them it falls. */
  at(now: number): { a: Frame; b: Frame; f: number } | null {
    if (!this.ready) return null;
    // After sleep or a hidden tab the queue is far behind; start over instead of catching up.
    if (this.lastRequested < now - this.stepMs) this.restart(now, this.stepMs / 1000);
    else this.fill(now);
    while (this.frames.length > 2 && this.frames[1].time <= now) this.recycle(1);
    const [a, b = a] = this.frames;
    if (!a) return null;
    const f = a === b ? 0 : Math.min(1, Math.max(0, (now - a.time) / (b.time - a.time)));
    return { a, b, f };
  }
}

export interface SearchHit {
  name: string;
  id: number;
  /** NORAD ID of what to show: the satellite itself, or the station it is attached to. */
  opens: number;
}

const normalize = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/**
 * Best matches first: exact NORAD ID, then names starting with the query, then the rest. Ties go to
 * the lower catalog number, so a station's first module comes before the parts added later.
 */
export function search(catalog: Catalog, query: string, limit = 20): SearchHit[] {
  const q = normalize(query);
  if (!q) return [];
  const isNumber = /^\d+$/.test(q);
  const ranked: { rank: number; hit: SearchHit }[] = [];
  const consider = (name: string, id: number, opens: number) => {
    const n = normalize(name);
    let rank = -1;
    if (isNumber && String(id) === q) rank = 0;
    else if (n === q || n.startsWith(`${q} `)) rank = 1;
    else if (n.startsWith(q)) rank = 2;
    else if (isNumber && String(id).startsWith(q)) rank = 3;
    else if (n.includes(` ${q}`)) rank = 4;
    else if (n.includes(q)) rank = 5;
    if (rank >= 0) ranked.push({ rank, hit: { name, id, opens } });
  };
  catalog.names.forEach((name, i) => consider(name, catalog.ids[i], catalog.ids[i]));
  for (const { name, id, station } of catalog.parts) consider(name, id, station);
  return ranked
    .sort((x, y) => x.rank - y.rank || x.hit.id - y.hit.id)
    .slice(0, limit)
    .map((r) => r.hit);
}
