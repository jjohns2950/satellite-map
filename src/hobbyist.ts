import type { HobbyistFile } from '../scripts/hobbyist.mjs';
import type { Omm } from './omm.ts';

/** The orbits in the file of hobbyist observations. Throws if it is something else. */
export function readHobbyists(file: unknown): Omm[] {
  const objects = (file as HobbyistFile | null)?.objects;
  if (!Array.isArray(objects)) throw new Error('not a file of hobbyist orbits');
  return objects;
}

/** Leaves out the objects that CelesTrak has too, since its orbits are newer and more exact. */
export function withoutListed(hobbyists: readonly Omm[], celestrak: readonly Omm[]): Omm[] {
  const listed = new Set(celestrak.map((o) => o.NORAD_CAT_ID));
  return hobbyists.filter((o) => !listed.has(o.NORAD_CAT_ID));
}
