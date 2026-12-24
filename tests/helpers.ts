import { readFileSync } from 'node:fs';
import { parseOmmCsv, type Omm } from '../src/omm.ts';

export const seedText = readFileSync(new URL('../seed/active.csv', import.meta.url), 'utf8');
export const seedMeta = JSON.parse(readFileSync(new URL('../seed/meta.json', import.meta.url), 'utf8')) as {
  fetchedAt: string;
  rowCount: number;
};
export const seed = parseOmmCsv(seedText);
export const seedTime = Date.parse(seedMeta.fetchedAt);

export function byId(id: number): Omm {
  const o = seed.find((s) => s.NORAD_CAT_ID === id);
  if (!o) throw new Error(`no ${id} in the seed`);
  return o;
}
