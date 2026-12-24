import { describe, expect, it } from 'vitest';
import { launchText } from '../src/format.ts';
import { launchId, launchYear, siblingsOf } from '../src/omm.ts';
import { byId, seed } from './helpers.ts';

const launches = seed.map(launchId);
const indexOf = (noradId: number) => seed.findIndex((o) => o.NORAD_CAT_ID === noradId);
const ISS = 25544;
const TIANHE = 48274;

describe('launch ID', () => {
  const id = (OBJECT_ID: string) => launchId({ ...byId(ISS), OBJECT_ID });

  it('is the year and launch number, without the piece letters', () => {
    expect(id('2022-053A')).toBe('2022-053');
    expect(id('2022-053BC')).toBe('2022-053');
  });

  it('is unknown for objects released from the ISS, which carry its ID but went up later', () => {
    expect(id('1998-067A')).toBe('1998-067');
    expect(id('1998-067YM')).toBeNull();
    expect(id('1998-067AB')).toBeNull();
  });

  it.each(['', 'UNKNOWN', '2022', '2022-05', '2022-5A', '22-053A', ' 2022-053A', 'X2022-053A'])(
    'is null for %j, which does not start with YYYY-NNN',
    (value) => {
      expect(id(value)).toBeNull();
    },
  );
});

describe('launch siblings', () => {
  it('are the others with the same launch ID', () => {
    const ids = ['2022-053', '2021-035', '2022-053', null, '2022-053'];
    expect(siblingsOf(ids, 2)).toEqual([0, 4]);
    expect(siblingsOf(ids, 1)).toEqual([]);
  });

  it('do not exist for a satellite with no launch ID, even if others have none', () => {
    expect(siblingsOf([null, null, '2022-053'], 0)).toEqual([]);
  });

  it('do not exist for a satellite that is not in the list', () => {
    expect(siblingsOf(['2022-053', null], -1)).toEqual([]);
  });

  it.each([
    ['2022-053', 45],
    ['2025-276', 121],
    ['2021-035', 1],
    ['1998-067', 1],
  ])('in the seed, %s has %i active satellites, each with the rest as siblings', (launch, size) => {
    const members = launches.flatMap((l, i) => (l === launch ? [i] : []));
    expect(members).toHaveLength(size);
    for (const i of members) expect(siblingsOf(launches, i)).toEqual(members.filter((m) => m !== i));
  });

  it('do not exist for Tianhe or the ISS, though 11 others carry the ID of the ISS', () => {
    expect(siblingsOf(launches, indexOf(TIANHE))).toEqual([]);
    expect(siblingsOf(launches, indexOf(ISS))).toEqual([]);
    expect(seed.filter((o) => o.OBJECT_ID.startsWith('1998-067'))).toHaveLength(12);
  });

  it('are most numerous for 2025-276', () => {
    const sizes = new Map<string | null, number>();
    for (const l of launches) sizes.set(l, (sizes.get(l) ?? 0) + 1);
    expect([...sizes].sort((a, b) => b[1] - a[1])[0]).toEqual(['2025-276', 121]);
  });
});

describe('launch text in the details', () => {
  it('counts the siblings', () => {
    expect(launchText(byId(52656), 44)).toBe('Launch siblings: 44');
    expect(launchText(byId(TIANHE), 0)).toBe('Launch siblings: 0');
    expect(launchText(byId(ISS), 0)).toBe('Launch siblings: 0');
  });

  it('says where a satellite released from the ISS came from', () => {
    const KNACKSAT_2 = 67683;
    expect(launchText(byId(KNACKSAT_2), 0)).toBe('Released from ISS');
  });

  it('does not claim a number when the launch is unknown', () => {
    expect(launchText({ ...byId(ISS), OBJECT_ID: '' }, 0)).toBe('Launch siblings: unknown');
  });
});

describe('launch year of objects released from the ISS', () => {
  it('is known only for the ISS itself', () => {
    const group = seed.filter((o) => o.OBJECT_ID.startsWith('1998-067'));
    expect(group.filter((o) => launchYear(o) !== null).map((o) => o.NORAD_CAT_ID)).toEqual([ISS]);
    expect(launchYear(byId(ISS))).toBe(1998);
  });

  it('is unknown for a two-letter piece that starts with A', () => {
    expect(launchYear({ ...byId(ISS), OBJECT_ID: '1998-067AB' })).toBeNull();
  });

  it('is unchanged for every other launch', () => {
    expect(launchYear(byId(TIANHE))).toBe(2021);
    expect(launchYear({ ...byId(ISS), OBJECT_ID: '1998-066B' })).toBe(1998);
  });
});
