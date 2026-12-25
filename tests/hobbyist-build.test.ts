import { twoline2satrec } from 'satellite.js';
import { describe, expect, it } from 'vitest';
import { buildHobbyist, checkHobbyist, parseTles } from '../scripts/hobbyist.mjs';
import { toSatrec, stateAt } from '../src/orbit.ts';
import { fakeTle } from './tle.ts';

describe('reading TLEs', () => {
  it('gives the same fields as CelesTrak', () => {
    const [o] = parseTles(fakeTle({ name: 'USA 900', id: '39462', designator: '13072A', epoch: '26350.25000000' }));
    expect(o).toEqual({
      OBJECT_NAME: 'USA 900',
      OBJECT_ID: '2013-072A',
      EPOCH: '2026-12-16T06:00:00.000000',
      NORAD_CAT_ID: 39462,
      ELEMENT_SET_NO: 0,
      MEAN_MOTION: 15,
      ECCENTRICITY: 0.0012,
      INCLINATION: 70,
      RA_OF_ASC_NODE: 112.7528,
      ARG_OF_PERICENTER: 119.9676,
      MEAN_ANOMALY: 240.0323,
      BSTAR: 0.000012345,
      MEAN_MOTION_DOT: 0.00001,
      MEAN_MOTION_DDOT: 0,
    });
  });

  it('places a satellite where a TLE reader does', () => {
    const text = fakeTle({ id: '39462', epoch: '26350.12345678', drag: '-12345-3' });
    const [, one, two] = text.split('\r\n');
    const time = Date.parse('2026-12-25T00:00:00Z');
    const ours = stateAt(toSatrec(parseTles(text)[0]), time)!;
    const theirs = stateAt(twoline2satrec(one, two), time)!;
    expect(ours.lat).toBeCloseTo(theirs.lat, 3);
    expect(ours.lon).toBeCloseTo(theirs.lon, 3);
    expect(ours.altKm).toBeCloseTo(theirs.altKm, 2);
  });

  it('reads catalog numbers of 100000 and up, which TLEs write with a letter', () => {
    const id = (text: string) => parseTles(fakeTle({ id: text }))[0].NORAD_CAT_ID;
    expect(id('A0658')).toBe(100_658);
    expect(id('H0000')).toBe(170_000);
    expect(id('J0000')).toBe(180_000); // I and O are not used
    expect(id('P0001')).toBe(230_001);
    expect(id('Z9999')).toBe(339_999);
  });

  it('reads launches of the last century', () => {
    expect(parseTles(fakeTle({ id: '06792', designator: '73056B' }))[0].OBJECT_ID).toBe('1973-056B');
  });

  it('leaves the launch of a temporary number out, since that is made up too', () => {
    expect(parseTles(fakeTle({ id: '99051', designator: '25617A' }))[0].OBJECT_ID).toBe('');
  });

  it('spells out Starshield', () => {
    const name = (text: string) => parseTles(fakeTle({ id: '99051', name: text }))[0].OBJECT_NAME;
    expect(name('USA 456 StarSh')).toBe('USA 456 Starshield');
    expect(name('StarSh train')).toBe('Starshield train');
  });

  it('skips a TLE with a wrong checksum and keeps the rest', () => {
    const bad = fakeTle({ id: '11111' }).replace('112.7528', '113.7528');
    expect(parseTles(bad + fakeTle({ id: '22222' })).map((o) => o.NORAD_CAT_ID)).toEqual([22_222]);
  });

  it('finds nothing in something else', () => {
    expect(parseTles('<html>\n<body>Not found</body>\n</html>')).toEqual([]);
  });
});

describe('combining the two files', () => {
  const observed = fakeTle({ id: '03889', epoch: '22058.00000000' }) + fakeTle({ id: '39462', epoch: '26350.00000000' });
  const daily = fakeTle({ id: '03889', epoch: '26359.50000000', inclination: '13.9000' });
  const file = buildHobbyist(observed, daily, { fetchedAt: '2026-12-25T18:00:00.000Z', etags: { observed: '"a"', daily: '"b"' } });

  it('uses the daily orbit but keeps the date of the last observation', () => {
    expect(file.objects[0]).toMatchObject({
      NORAD_CAT_ID: 3889,
      EPOCH: '2026-12-25T12:00:00.000000',
      INCLINATION: 13.9,
      OBSERVED: '2022-02-27T00:00:00.000000',
    });
  });

  it('uses the observed orbit where there is no daily one', () => {
    expect(file.objects[1]).toMatchObject({ EPOCH: '2026-12-16T00:00:00.000000', OBSERVED: '2026-12-16T00:00:00.000000' });
  });

  it('keeps an object that is only in the daily file, without a date', () => {
    const { objects } = buildHobbyist(observed, daily + fakeTle({ id: '44444' }), { fetchedAt: '', etags: {} });
    expect(objects.find((o) => o.NORAD_CAT_ID === 44_444)?.OBSERVED).toBeNull();
  });
});

describe('checking a file before it is published', () => {
  const [one] = buildHobbyist(fakeTle({ id: '39462' }), '', { fetchedAt: '', etags: {} }).objects;
  const file = (n: number) => ({ fetchedAt: '', etags: {}, objects: Array.from({ length: n }, () => one) });

  it('needs a few hundred objects', () => {
    expect(checkHobbyist(file(300))).toEqual({ ok: true, count: 300 });
    expect(checkHobbyist(file(299))).toEqual({ ok: false, reason: 'only 299 objects, expected at least 300' });
    expect(checkHobbyist({ hello: 1 }).ok).toBe(false);
    expect(checkHobbyist(null).ok).toBe(false);
  });
});
