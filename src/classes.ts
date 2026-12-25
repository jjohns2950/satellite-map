export type ClassId = 'station' | 'starlink' | 'oneweb' | 'heo' | 'geo' | 'leo' | 'other' | 'unlisted' | 'unlistedOld';

export interface SatClass {
  id: ClassId;
  label: string;
  color: string;
  /** Dot size in CSS pixels at zoom 1. */
  size: number;
  alpha: number;
  /** Drawn as a ring instead of a dot. */
  hollow?: true;
}

/**
 * In draw order: Starlink first so it sits underneath everything else.
 * Every pair stays at least 9 OKLab dE apart (target 8) under simulated protan, deutan and
 * tritan vision on the ocean color.
 */
export const CLASSES: readonly SatClass[] = [
  { id: 'starlink', label: 'Starlink', color: '#547694', size: 1.3, alpha: 0.8 },
  { id: 'leo', label: 'Low orbit', color: '#8fd3f4', size: 1.8, alpha: 0.9 },
  { id: 'oneweb', label: 'OneWeb', color: '#35cc5c', size: 1.9, alpha: 1 },
  { id: 'other', label: 'Medium and other', color: '#f2e868', size: 2.8, alpha: 1 },
  { id: 'geo', label: 'Geosynchronous', color: '#d9560f', size: 2.8, alpha: 1 },
  { id: 'heo', label: 'Highly elliptical', color: '#dc80d6', size: 3.2, alpha: 1 },
  // Not on CelesTrak's list. Hobbyists only supply the orbit: the satellites are mostly classified government ones.
  // The same color twice: the ring tells them apart, on the map and in the legend.
  {
    id: 'unlistedOld',
    label: 'Unlisted, old orbit (tracked by hobbyists)',
    color: '#a83cf5',
    size: 4.2,
    alpha: 1,
    hollow: true,
  },
  { id: 'unlisted', label: 'Unlisted (tracked by hobbyists)', color: '#a83cf5', size: 3.6, alpha: 1 },
  { id: 'station', label: 'Space stations', color: '#ffffff', size: 5, alpha: 1 },
];

export const CLASS_INDEX = Object.fromEntries(CLASSES.map((c, i) => [c.id, i])) as Record<ClassId, number>;

/**
 * The NORAD ID of the first module of each space station, Zarya and Tianhe, which stands for all of it,
 * and the station's name on the map.
 */
export const STATIONS: ReadonlyMap<number, string> = new Map([
  [25544, 'ISS'],
  [48274, 'CSS'],
]);

export interface ClassInput {
  noradId: number;
  name: string;
  eccentricity: number;
  periodMin: number;
  apogeeKm: number;
}

/** For satellites from CelesTrak. The order of these tests matters: the first match wins. */
export function classify(s: ClassInput): ClassId {
  if (STATIONS.has(s.noradId)) return 'station';
  if (/^STARLINK\b/i.test(s.name)) return 'starlink';
  if (/^ONEWEB\b/i.test(s.name)) return 'oneweb';
  if (s.eccentricity >= 0.25) return 'heo';
  if (s.periodMin >= 1400 && s.periodMin <= 1480) return 'geo';
  if (s.apogeeKm < 2000) return 'leo';
  return 'other';
}
