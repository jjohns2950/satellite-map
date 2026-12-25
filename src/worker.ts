import type { SatRec } from 'satellite.js';
import { CLASSES, CLASS_INDEX } from './classes.ts';
import { readHobbyists, withoutListed } from './hobbyist.ts';
import { classOf, launchId, parseOmmCsv, type Omm } from './omm.ts';
import { propagateAll, toSatrec } from './orbit.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { groupStations } from './stations.ts';

let omms: Omm[] = [];
/** The last hobbyist orbits that loaded. */
let hobbyists: Omm[] = [];
let satrecs: (SatRec | null)[] = [];
let classes = new Uint8Array(0);

const post = (message: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(message, transfer);

function satrecOf(o: Omm): SatRec | null {
  try {
    return toSatrec(o);
  } catch {
    return null; // counted as dropped on every propagation
  }
}

/** Keeps the orbits it has if new ones cannot be had, so that the map never waits on this source. */
async function loadHobbyists(url: string) {
  try {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    hobbyists = readHobbyists(await response.json());
  } catch (error) {
    console.warn('Hobbyist orbits did not load:', error);
  }
}

async function load(url: string, hobbyistUrl: string, key: string) {
  try {
    const [response] = await Promise.all([fetch(url), loadHobbyists(hobbyistUrl)]);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseOmmCsv(await response.text());
    if (parsed.length === 0) throw new Error('the data file is empty');
    const recs = parsed.map(satrecOf);
    const { parts, attached } = groupStations(parsed, recs);
    const isShown = (_: unknown, i: number) => !attached.has(i);
    // Swap only once everything is ready; until here, propagation keeps using the old data.
    const others = withoutListed(hobbyists, parsed);
    omms = [...parsed.filter(isShown), ...others];
    satrecs = [...recs.filter(isShown), ...others.map(satrecOf)];
    classes = Uint8Array.from(omms, (o) => CLASS_INDEX[classOf(o)]);
    post({
      type: 'loaded',
      key,
      catalog: {
        names: omms.map((o) => o.OBJECT_NAME),
        ids: Int32Array.from(omms, (o) => o.NORAD_CAT_ID),
        classes: classes.slice(),
        launches: omms.map(launchId),
        parts,
      },
    });
  } catch (error) {
    post({ type: 'load-error', key, message: error instanceof Error ? error.message : String(error) });
  }
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  switch (data.type) {
    case 'load':
      void load(data.url, data.hobbyistUrl, data.key);
      break;
    case 'propagate': {
      const bytes = satrecs.length * 3 * 4;
      const positions = new Float32Array(data.buffer?.byteLength === bytes ? data.buffer : new ArrayBuffer(bytes));
      const { counts, dropped } = propagateAll(satrecs, classes, data.time, positions, CLASSES.length);
      post({ type: 'frame', gen: data.gen, time: data.time, positions, counts, dropped }, [positions.buffer]);
      break;
    }
    case 'detail':
      post({ type: 'detail', id: data.id, omm: omms.find((o) => o.NORAD_CAT_ID === data.id) ?? null });
      break;
  }
};
