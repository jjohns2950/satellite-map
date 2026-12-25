import { isHobbyist, isOldOrbit, isReleasedFromIss, launchId, type Omm } from './omm.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const YEAR = 365.25 * DAY;

/** A duration in the largest unit that keeps it readable: "42 min", "7 h", "3 days", "6.5 years". */
export function ageText(ms: number): string {
  if (ms < 0) return `${ageText(-ms)} ahead`;
  if (ms < HOUR) return `${Math.floor(ms / 60_000)} min`;
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)} h`;
  if (ms < 2 * YEAR) return `${Math.floor(ms / DAY)} days`;
  return `${(ms / YEAR).toFixed(1)} years`;
}

/** How old the downloaded data is, and whether that is past the 24-hour warning point. */
export function dataAge(ms: number): { text: string; stale: boolean } {
  const stale = ms > DAY;
  const text = `Data ${ageText(Math.max(0, ms))} old`;
  return { text: stale ? `Warning: ${text.toLowerCase()}. Positions may be off.` : text, stale };
}

export const lat = (d: number) => `${Math.abs(d).toFixed(2)}° ${d < 0 ? 'S' : 'N'}`;
export const lon = (d: number) => `${Math.abs(d).toFixed(2)}° ${d < 0 ? 'W' : 'E'}`;

/** What the details say about a satellite's launch, given how many siblings it has. */
export function launchText(o: Omm, siblings: number): string {
  if (isReleasedFromIss(o)) return 'Released from ISS';
  return `Launch siblings: ${launchId(o) === null ? 'unknown' : siblings}`;
}

/** Who measured the orbit, if it was not CelesTrak's source. */
export const orbitSource = (o: Omm) => (isHobbyist(o) ? 'SeeSat-L observers, via Mike McCants' : null);

/** What the details warn about in an unlisted satellite's orbit. Empty if there is nothing to say. */
export const orbitWarning = (o: Omm, now: number) =>
  isHobbyist(o) && isOldOrbit(o, now) ? 'This orbit is old, so any position is a rough guess.' : '';
