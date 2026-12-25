import { csvParse } from 'd3-dsv';
import { classify, type ClassId } from './classes.ts';

const EARTH_RADIUS_KM = 6378.137;
const MU = 398600.4418; // km^3/s^2

/** One orbital-data row with its numeric fields converted. Field names follow the OMM standard. */
export type Omm = {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  EPOCH: string;
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
  /** Only on orbits from hobbyists: when the object was last seen, or null if unknown. EPOCH can be later. */
  OBSERVED?: string | null;
};

/** Parses CelesTrak's OMM CSV. Catalog numbers are plain integers, so six digits need no special case. */
export function parseOmmCsv(text: string): Omm[] {
  return csvParse(text, (row): Omm => {
    const num = (key: string) => Number(row[key] || NaN);
    return {
      OBJECT_NAME: (row.OBJECT_NAME ?? '').trim(),
      OBJECT_ID: (row.OBJECT_ID ?? '').trim(),
      EPOCH: row.EPOCH ?? '',
      NORAD_CAT_ID: num('NORAD_CAT_ID'),
      ELEMENT_SET_NO: num('ELEMENT_SET_NO'),
      MEAN_MOTION: num('MEAN_MOTION'),
      ECCENTRICITY: num('ECCENTRICITY'),
      INCLINATION: num('INCLINATION'),
      RA_OF_ASC_NODE: num('RA_OF_ASC_NODE'),
      ARG_OF_PERICENTER: num('ARG_OF_PERICENTER'),
      MEAN_ANOMALY: num('MEAN_ANOMALY'),
      BSTAR: num('BSTAR'),
      MEAN_MOTION_DOT: num('MEAN_MOTION_DOT'),
      MEAN_MOTION_DDOT: num('MEAN_MOTION_DDOT'),
    };
  });
}

export const periodMinutes = (o: Omm) => 1440 / o.MEAN_MOTION;

export function apogeeKm(o: Omm): number {
  const n = (o.MEAN_MOTION * 2 * Math.PI) / 86400;
  return Math.cbrt(MU / (n * n)) * (1 + o.ECCENTRICITY) - EARTH_RADIUS_KM;
}

export function classOf(o: Omm, now = Date.now()): ClassId {
  if (isHobbyist(o)) return isOldOrbit(o, now) ? 'unlistedOld' : 'unlisted';
  return classify({
    noradId: o.NORAD_CAT_ID,
    name: o.OBJECT_NAME,
    eccentricity: o.ECCENTRICITY,
    periodMin: periodMinutes(o),
    apogeeKm: apogeeKm(o),
  });
}

/** Times are UTC but carry no suffix, and Date would otherwise read them as local time. */
const utcMs = (time: string) => Date.parse(time.endsWith('Z') ? time : `${time}Z`);
export const epochMs = (o: Omm) => utcMs(o.EPOCH);

/** Whether an orbit comes from hobbyist observers and not from CelesTrak. */
export const isHobbyist = (o: Omm) => o.OBSERVED !== undefined;

/** When the orbit was measured. For a hobbyist's that is the last observation, or NaN if unknown. */
export const observedMs = (o: Omm) => (o.OBSERVED === undefined ? epochMs(o) : o.OBSERVED === null ? NaN : utcMs(o.OBSERVED));

/** Observers number objects they have not matched to the US catalog from 90000 to 99999, which it does not use. */
export const hasTemporaryNumber = (o: Omm) => isHobbyist(o) && o.NORAD_CAT_ID >= 90_000 && o.NORAD_CAT_ID < 100_000;

/** What to call an object on the map. An observer's own label must not pass for a confirmed identity. */
export const titleOf = (o: Omm) => (hasTemporaryNumber(o) ? 'Unknown' : o.OBJECT_NAME);

/** Low orbits decay and change quickly. High ones keep their shape for years. The limits are a judgment. */
const OLD_LOW_MS = 60 * 86_400_000;
const OLD_HIGH_MS = 730 * 86_400_000;

/** Whether an orbit was measured too long ago to trust the position. */
export const isOldOrbit = (o: Omm, now: number) =>
  !(now - observedMs(o) <= (apogeeKm(o) < 2000 ? OLD_LOW_MS : OLD_HIGH_MS));

/**
 * Satellites released from the ISS carry its designator, 1998-067, with other piece letters. They went up
 * years later, on launches the data does not give.
 */
export const isReleasedFromIss = (o: Omm) => /^1998-067(?!A$)/.test(o.OBJECT_ID);

/** The launch part of the international designator: 2022-053 for 2022-053A. Null if the launch is unknown. */
export const launchId = (o: Omm): string | null =>
  isReleasedFromIss(o) ? null : (/^\d{4}-\d{3}/.exec(o.OBJECT_ID)?.[0] ?? null);

/** Indexes of the other satellites from the same launch as the one at `index`. */
export function siblingsOf(launches: readonly (string | null)[], index: number): number[] {
  const launch = launches[index] ?? null;
  return launch === null ? [] : launches.flatMap((l, i) => (l === launch && i !== index ? [i] : []));
}

/** The international designator starts with the launch year, for example 1998-067A. */
export function launchYear(o: Omm): number | null {
  if (isReleasedFromIss(o)) return null;
  const m = /^(\d{4})-/.exec(o.OBJECT_ID);
  return m ? Number(m[1]) : null;
}
