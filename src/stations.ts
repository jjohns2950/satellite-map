import type { SatRec } from 'satellite.js';
import { STATION_IDS } from './classes.ts';
import { epochMs, isReleasedFromIss, launchYear, type Omm } from './omm.ts';
import { distanceKm } from './orbit.ts';
import type { Part } from './protocol.ts';

/** Attached craft come out 0 to 1 km apart, and everything else thousands. */
const TOUCHING_KM = 50;
/**
 * Greatest difference in orbits per day. A station raising its orbit by a few m/s changes its own by up to
 * 0.02 before the data for its parts catches up.
 */
const SAME_ORBIT = 0.02;
const STEP_MS = 10 * 60_000;

/**
 * Finds the modules and docked craft of each space station, oldest first. The data lists each as a satellite
 * of its own, in the same place. `attached` holds their indexes.
 *
 * They are found by position, because craft come and go. Each is compared with the station at every moment
 * between the times their orbits were measured: after a burn in between, the two orbits still cross at the
 * burn, but are hundreds of kilometers apart a day later.
 */
export function groupStations(
  omms: readonly Omm[],
  satrecs: readonly (SatRec | null)[],
): { parts: Part[]; attached: Set<number> } {
  const attached = new Set<number>();
  const found: { part: Part; launched: string }[] = [];
  for (const [s, station] of omms.entries()) {
    const stationRec = satrecs[s];
    if (!STATION_IDS.has(station.NORAD_CAT_ID) || !stationRec) continue;
    for (const [i, omm] of omms.entries()) {
      const rec = satrecs[i];
      if (!rec || STATION_IDS.has(omm.NORAD_CAT_ID) || isReleasedFromIss(omm)) continue;
      if (!(Math.abs(omm.MEAN_MOTION - station.MEAN_MOTION) <= SAME_ORBIT)) continue;
      if (!touches(stationRec, rec, epochMs(station), epochMs(omm))) continue;
      attached.add(i);
      found.push({
        part: { station: station.NORAD_CAT_ID, id: omm.NORAD_CAT_ID, name: omm.OBJECT_NAME, year: launchYear(omm) },
        launched: omm.OBJECT_ID, // sorts by date: year, then launch number
      });
    }
  }
  found.sort((x, y) => (x.launched < y.launched ? -1 : x.launched > y.launched ? 1 : 0));
  return { parts: found.map((f) => f.part), attached };
}

/** "ISS (NAUKA)" as "Nauka", for a list that already says which station. Short words stay in capitals, like NG-25. */
export const partName = (name: string) =>
  name
    .replace(/^(?:ISS|CSS) \((.+)\)$/, '$1')
    .replace(/[A-Z]{4,}/g, (word) => word[0] + word.slice(1).toLowerCase());

/** Whether two craft were in the same place at some moment between two times. */
function touches(a: SatRec, b: SatRec, timeA: number, timeB: number): boolean {
  const [from, to] = timeA < timeB ? [timeA, timeB] : [timeB, timeA];
  for (let t = from; t < to; t += STEP_MS) if (distanceKm(a, b, t) < TOUCHING_KM) return true;
  return distanceKm(a, b, to) < TOUCHING_KM;
}
