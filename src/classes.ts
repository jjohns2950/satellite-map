export type ClassId = 'station' | 'starlink' | 'broadband' | 'heo' | 'geo' | 'leo' | 'medium' | 'unlisted';

export interface SatClass {
  id: ClassId;
  label: string;
  color: string;
  /** Dot size in CSS pixels at zoom 1. */
  size: number;
  alpha: number;
}

/**
 * In draw order: Starlink first so it sits underneath everything else, then the networks like it.
 * Every pair stays at least 9 OKLab dE apart (target 8) under simulated protan, deutan and
 * tritan vision on the ocean color, at the opacity given here. Tested in classes.test.ts.
 */
export const CLASSES: readonly SatClass[] = [
  { id: 'starlink', label: 'Starlink', color: '#547694', size: 1.3, alpha: 0.8 },
  { id: 'broadband', label: 'Other broadband', color: '#35cc5c', size: 1.9, alpha: 1 },
  { id: 'leo', label: 'Low orbit', color: '#8fd3f4', size: 1.8, alpha: 1 },
  { id: 'medium', label: 'Medium orbit', color: '#f2e868', size: 2.8, alpha: 1 },
  { id: 'geo', label: 'Geosynchronous', color: '#d9560f', size: 2.8, alpha: 1 },
  { id: 'heo', label: 'Highly elliptical', color: '#dc80d6', size: 3.2, alpha: 1 },
  // Not on CelesTrak's list. Hobbyists only supply the orbit: the satellites are mostly classified government ones.
  { id: 'unlisted', label: 'Unlisted', color: '#a83cf5', size: 3.6, alpha: 1 },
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
}

/** Large internet networks other than Starlink, as CelesTrak names them. Hulianwang is China's Guowang. */
const BROADBAND = /^(?:ONEWEB|KUIPER|HULIANWANG|QIANFAN)\b/i;

/** For satellites from CelesTrak. The order of these tests matters: the first match wins. */
export function classify(s: ClassInput): ClassId {
  if (STATIONS.has(s.noradId)) return 'station';
  if (/^STARLINK\b/i.test(s.name)) return 'starlink';
  if (BROADBAND.test(s.name)) return 'broadband';
  if (s.eccentricity >= 0.25) return 'heo';
  if (s.periodMin >= 1400 && s.periodMin <= 1520) return 'geo';
  if (s.periodMin <= 128) return 'leo';
  return 'medium';
}
