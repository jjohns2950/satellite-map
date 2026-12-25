import { hasTemporaryNumber, isHobbyist, isOldOrbit, isReleasedFromIss, launchId, type Omm } from './omm.ts';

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

/** What the details add about where an orbit comes from and how far to trust it. Nothing for CelesTrak's. */
export function orbitNotes(o: Omm, now: number): string[] {
  if (!isHobbyist(o)) return [];
  const notes = ['Orbit from hobbyist observers, collected by Mike McCants. CelesTrak does not list this object.'];
  if (isOldOrbit(o, now)) notes.push('This orbit is old, so any position is a rough guess.');
  if (hasTemporaryNumber(o)) {
    const called = /^unk/i.test(o.OBJECT_NAME) ? '' : ` call it "${o.OBJECT_NAME}" but`;
    notes.push(
      `Observers${called} have not matched it to a catalog number. It may be the same satellite as another one shown here.`,
    );
  }
  return notes;
}
