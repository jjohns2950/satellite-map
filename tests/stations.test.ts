import { describe, expect, it } from 'vitest';
import type { Omm } from '../src/omm.ts';
import { toSatrec } from '../src/orbit.ts';
import { groupStations, partName } from '../src/stations.ts';
import { byId, seed } from './helpers.ts';

const ISS = 25544;
const TIANHE = 48274;
const NAUKA = 49044;

const group = (omms: Omm[]) => groupStations(omms, omms.map(toSatrec));
const partsOf = (station: number, omms: Omm[] = seed) =>
  group(omms)
    .parts.filter((p) => p.station === station)
    .map((p) => `${partName(p.name)} ${p.year}`);

const ISS_PARTS = [
  'Unity 1998',
  'Zvezda 2000',
  'Destiny 2001',
  'Poisk 2009',
  'Nauka 2021',
  'Progress-MS 34 2026',
  'Soyuz-MS 29 2026',
  'Progress-MS 35 2026',
  'Crew Dragon 13 2026',
  'Progress-MS 36 2026',
  'Cygnus NG-25 2026',
];

describe('what is attached to a space station', () => {
  it('is its later modules and docked craft, oldest first, each with its own launch year', () => {
    expect(partsOf(ISS)).toEqual(ISS_PARTS);
    expect(partsOf(TIANHE)).toEqual(['Wentian 2022', 'Mengtian 2022', 'Tianzhou-10 2026', 'Shenzhou-24 (SZ-24) 2026']);
  });

  it('is marked by index, so that it can be left off the map', () => {
    const { parts, attached } = group(seed);
    expect([...attached].map((i) => seed[i].NORAD_CAT_ID).sort()).toEqual(parts.map((p) => p.id).sort());
    expect(attached.size).toBe(15);
    expect(parts.map((p) => p.id)).not.toContain(ISS);
    expect(parts.map((p) => p.id)).not.toContain(TIANHE);
  });

  it('leaves out satellites released from the ISS, even while they are still beside it', () => {
    const released = { ...byId(NAUKA), OBJECT_ID: '1998-067ZZ', NORAD_CAT_ID: 1 };
    expect(partsOf(ISS, [byId(ISS), released])).toEqual([]);
  });

  it('leaves out craft in the same orbit that are somewhere else along it', () => {
    const behind = { ...byId(NAUKA), MEAN_ANOMALY: (byId(NAUKA).MEAN_ANOMALY + 355) % 360 };
    expect(partsOf(ISS, [byId(ISS), behind])).toEqual([]);
  });

  it('leaves out craft that only pass by', () => {
    const passing = { ...byId(ISS), OBJECT_ID: '2026-999A', NORAD_CAT_ID: 1, MEAN_MOTION: byId(ISS).MEAN_MOTION + 0.05 };
    expect(partsOf(ISS, [byId(ISS), passing])).toEqual([]);
  });

  it('is empty without the station, and skips records the orbit model rejects', () => {
    expect(partsOf(ISS, [byId(NAUKA)])).toEqual([]);
    const broken = { ...byId(NAUKA), MEAN_MOTION: NaN };
    expect(partsOf(ISS, [byId(ISS), broken])).toEqual([]);
    expect(groupStations([byId(ISS), byId(NAUKA)], [toSatrec(byId(ISS)), null]).parts).toEqual([]);
  });

  // The station raises its orbit now and then, and the data for its parts can be hours behind its own.
  it.each([0.5, 1, 2, 3])('is the same after the station raises its orbit by %d m/s and only its own data is updated', (metersPerSecond) => {
    const before = byId(ISS);
    const slower = ((3 * metersPerSecond) / 7660) * before.MEAN_MOTION;
    const HOURS_SINCE = 3; // the parts' data is 9 hours older than the station's, so the burn falls between
    const boosted: Omm = {
      ...before,
      MEAN_MOTION: before.MEAN_MOTION - slower,
      MEAN_ANOMALY: (before.MEAN_ANOMALY - slower * 360 * (HOURS_SINCE / 24) + 360) % 360,
    };
    const stale = seed.filter((o) => o.EPOCH === byId(NAUKA).EPOCH && ISS_PARTS.includes(`${partName(o.OBJECT_NAME)} ${o.OBJECT_ID.slice(0, 4)}`));
    expect(stale).toHaveLength(8);
    expect(partsOf(ISS, [boosted, ...stale])).toEqual(ISS_PARTS.slice(3));
  });
});

describe('the name of a part', () => {
  it.each([
    ['ISS (NAUKA)', 'Nauka'],
    ['CSS (MENGTIAN)', 'Mengtian'],
    ['POISK', 'Poisk'],
    ['CREW DRAGON 13', 'Crew Dragon 13'],
    ['CYGNUS NG-25', 'Cygnus NG-25'],
    ['HTV-X2', 'HTV-X2'],
  ])('%s is shown as %s', (name, shown) => {
    expect(partName(name)).toBe(shown);
  });
});
