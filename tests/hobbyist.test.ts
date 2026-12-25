import { describe, expect, it } from 'vitest';
import { buildHobbyist } from '../scripts/hobbyist.mjs';
import { CLASSES } from '../src/classes.ts';
import { ageText, orbitSource, orbitWarning } from '../src/format.ts';
import { readHobbyists, withoutListed } from '../src/hobbyist.ts';
import { classOf, hasTemporaryNumber, isHobbyist, isOldOrbit, launchId, observedMs, titleOf, type Omm } from '../src/omm.ts';
import { byId, seed } from './helpers.ts';
import { fakeTle, type FakeTle } from './tle.ts';

const now = Date.parse('2026-12-25T00:00:00Z');
const day = 86_400_000;
const LOW = '15.00000000';
const HIGH = '1.00270000';
/** A satellite last observed on a day of 2026, or of another year if five digits are given. */
const object = (over: Partial<FakeTle> = {}): Omm =>
  readHobbyists(buildHobbyist(fakeTle({ id: '39462', ...over }), '', { fetchedAt: '', etags: {} }))[0];
/** Epoch text for so many days before `now`, which is day 359 of 2026. */
const daysAgo = (n: number) => {
  const date = new Date(now - n * day);
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return `${date.getUTCFullYear() % 100}${String((date.getTime() - start) / day + 1).padStart(3, '0')}.00000000`;
};

describe('hobbyist orbits', () => {
  it('have a class of their own, whatever the orbit or name', () => {
    expect(classOf(object())).toBe('unlisted');
    expect(classOf(object({ motion: HIGH }))).toBe('unlisted');
    expect(classOf(object({ eccentricity: '7000000', motion: '2.00000000' }))).toBe('unlisted');
    expect(isHobbyist(byId(25544))).toBe(false);
  });

  it('are one class, however long ago they were observed', () => {
    expect(classOf(object({ epoch: '19001.00000000' }))).toBe('unlisted');
    expect(CLASSES.filter((c) => c.label.includes('Unlisted')).map((c) => c.label)).toEqual(['Unlisted']);
  });

  it.each([
    ['low', 60, LOW],
    ['high', 730, HIGH],
  ])('in %s orbit are old when last observed more than %d days ago', (_name, limit, motion) => {
    expect(isOldOrbit(object({ epoch: daysAgo(limit), motion }), now)).toBe(false);
    expect(isOldOrbit(object({ epoch: daysAgo(limit + 1), motion }), now)).toBe(true);
  });

  it('are old by the last observation, not by the date of the daily file', () => {
    const file = buildHobbyist(
      fakeTle({ id: '03889', epoch: daysAgo(900), motion: HIGH }),
      fakeTle({ id: '03889', epoch: daysAgo(0), motion: HIGH }),
      { fetchedAt: '', etags: {} },
    );
    const [o] = readHobbyists(file);
    expect(observedMs(o)).toBe(now - 900 * day);
    expect(isOldOrbit(o, now)).toBe(true);
  });

  it('are old if nobody says when they were observed', () => {
    const file = buildHobbyist('', fakeTle({ id: '03889', epoch: daysAgo(0) }), { fetchedAt: '', etags: {} });
    expect(isOldOrbit(readHobbyists(file)[0], now)).toBe(true);
  });

  it('know a temporary number from a catalog number', () => {
    expect(hasTemporaryNumber(object({ id: '99051' }))).toBe(true);
    expect(hasTemporaryNumber(object({ id: 'A0658' }))).toBe(false);
    expect(hasTemporaryNumber({ ...byId(25544), NORAD_CAT_ID: 99_051 })).toBe(false); // CelesTrak has only real ones
    expect(launchId(object({ id: '99051' }))).toBeNull();
  });

  it('are titled "Unknown" under a temporary number, whatever observers call them', () => {
    expect(titleOf(object({ id: '99051', name: 'StarSh train' }))).toBe('Unknown');
    expect(titleOf(object({ id: '62355', name: 'USA 456 StarSh' }))).toBe('USA 456 Starshield');
    expect(titleOf(byId(25544))).toBe(byId(25544).OBJECT_NAME);
  });

  it('give way to CelesTrak where both have an object', () => {
    const both = [object({ id: '25544' }), object({ id: '39462' })];
    expect(withoutListed(both, seed).map((o) => o.NORAD_CAT_ID)).toEqual([39_462]);
  });

  it('are refused if the file is something else', () => {
    expect(() => readHobbyists({ hello: 1 })).toThrow();
    expect(() => readHobbyists(null)).toThrow();
  });
});

describe('what the details say about an orbit', () => {
  const OLD = 'This orbit is old, so any position is a rough guess.';

  it('names the source of an unlisted one, and only of that', () => {
    expect(orbitSource(object())).toBe('SeeSat-L observers, via Mike McCants');
    expect(orbitSource(byId(25544))).toBeNull();
  });

  it('warns about an old one, with or without a catalog number', () => {
    expect(orbitWarning(object({ epoch: daysAgo(100) }), now)).toBe(OLD);
    expect(orbitWarning(object({ id: '99051', epoch: daysAgo(100) }), now)).toBe(OLD);
  });

  it('says nothing more about a recent one', () => {
    expect(orbitWarning(object({ epoch: daysAgo(10) }), now)).toBe('');
    expect(orbitWarning(object({ id: '99051', epoch: daysAgo(10) }), now)).toBe('');
    expect(orbitWarning(byId(25544), now)).toBe('');
  });

  it('ages in years from two years on', () => {
    expect([729, 731, 2372].map((d) => ageText(d * day))).toEqual(['729 days', '2.0 years', '6.5 years']);
  });
});
