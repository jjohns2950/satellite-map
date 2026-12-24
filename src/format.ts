import { ISS_LAUNCH } from './omm.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A duration in the largest unit that keeps it readable: "42 min", "7 h", "3 days". */
export function ageText(ms: number): string {
  if (ms < 0) return `${ageText(-ms)} ahead`;
  if (ms < HOUR) return `${Math.floor(ms / 60_000)} min`;
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / DAY)} days`;
}

/** How old the downloaded data is, and whether that is past the 24-hour warning point. */
export function dataAge(ms: number): { text: string; stale: boolean } {
  const stale = ms > DAY;
  const text = `Data ${ageText(Math.max(0, ms))} old`;
  return { text: stale ? `Warning: ${text.toLowerCase()}. Positions may be off.` : text, stale };
}

export const lat = (d: number) => `${Math.abs(d).toFixed(2)}° ${d < 0 ? 'S' : 'N'}`;
export const lon = (d: number) => `${Math.abs(d).toFixed(2)}° ${d < 0 ? 'W' : 'E'}`;

/** What the details say about the rest of a satellite's launch, given how many others are active. */
export function launchText(launch: string | null, others: number): string {
  if (launch === null) return 'Launch ID unknown';
  if (others === 0) return `Launch ${launch}: no others active`;
  if (launch === ISS_LAUNCH) return `ISS and objects released from it: ${others + 1} active`;
  return `Launch ${launch}: ${others} ${others === 1 ? 'other' : 'others'} active`;
}
