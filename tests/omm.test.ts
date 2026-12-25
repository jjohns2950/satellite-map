import { describe, expect, it } from 'vitest';
import { classify } from '../src/classes.ts';
import { apogeeKm, classOf, epochMs, launchYear, parseOmmCsv, periodMinutes } from '../src/omm.ts';
import { stateAt, toSatrec } from '../src/orbit.ts';
import { byId, seed, seedMeta } from './helpers.ts';

const HEADER =
  'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';

describe('CSV parsing', () => {
  const [sat] = parseOmmCsv(
    `${HEADER}\r\n"TEST, SAT",2026-290J,2026-12-23T11:47:15.893088,15.5,.0027688,53.1,76.1844,82.8210,290.2820,0,U,101752,999,97,.3293E-3,.334E-5,0\r\n`,
  );

  it('keeps a six-digit catalog number intact', () => {
    expect(sat.NORAD_CAT_ID).toBe(101752);
    expect(toSatrec(sat).satnum).toBe('101752');
  });

  it('converts numeric fields, including .0027688 and .3293E-3 forms', () => {
    expect(sat.ECCENTRICITY).toBe(0.0027688);
    expect(sat.BSTAR).toBe(0.0003293);
    expect(sat.MEAN_MOTION_DDOT).toBe(0);
  });

  it('handles quoted commas and Windows line endings', () => {
    expect(sat.OBJECT_NAME).toBe('TEST, SAT');
  });

  it('reads EPOCH as UTC', () => {
    expect(new Date(epochMs(sat)).toISOString()).toBe('2026-12-23T11:47:15.893Z');
    expect(toSatrec(sat).jdsatepoch).toBeCloseTo(epochMs(sat) / 86400000 + 2440587.5, 7);
  });

  it('propagates a six-digit satellite', () => {
    expect(stateAt(toSatrec(sat), epochMs(sat))).not.toBeNull();
  });

  it('turns a blank number into NaN, not zero', () => {
    const [blank] = parseOmmCsv(`${HEADER}\nX,2026-001A,2026-01-01T00:00:00,,0,0,0,0,0,0,U,5,999,1,0,0,0`);
    expect(blank.MEAN_MOTION).toBeNaN();
  });

  it('parses the whole seed', () => {
    expect(seed.length).toBe(seedMeta.rowCount);
    expect(seed.filter((o) => o.NORAD_CAT_ID > 99999).length).toBeGreaterThan(1000);
  });

  it('reads the launch year', () => {
    expect(launchYear(byId(25544))).toBe(1998);
    expect(launchYear({ ...sat, OBJECT_ID: '' })).toBeNull();
  });
});

describe('class rules', () => {
  const base = { noradId: 1, name: 'X', eccentricity: 0.001, periodMin: 95 };

  it.each([
    ['station', { noradId: 25544, name: 'ISS (ZARYA)' }],
    ['station', { noradId: 48274, name: 'CSS (TIANHE)' }],
    ['starlink', { name: 'STARLINK-1008' }],
    ['broadband', { name: 'ONEWEB-0012' }],
    ['broadband', { name: 'KUIPER-00008' }],
    ['broadband', { name: 'HULIANWANG DIGUI-01' }],
    ['broadband', { name: 'QIANFAN-1' }],
    ['heo', { eccentricity: 0.25, periodMin: 718 }],
    ['geo', { periodMin: 1400 }],
    ['geo', { periodMin: 1520 }],
    ['medium', { periodMin: 1399.9 }],
    ['medium', { periodMin: 1520.1 }],
    ['leo', { periodMin: 128 }],
    ['medium', { periodMin: 128.1 }],
    ['medium', { periodMin: 718 }],
  ] as const)('%s: %o', (expected, over) => {
    expect(classify({ ...base, ...over })).toBe(expected);
  });

  it('applies the rules in order', () => {
    // Highly elliptical beats geosynchronous; the Starlink name beats an elliptical orbit.
    expect(classify({ ...base, eccentricity: 0.3, periodMin: 1436 })).toBe('heo');
    expect(classify({ ...base, name: 'STARLINK-1', eccentricity: 0.5 })).toBe('starlink');
    // A slightly elliptical orbit is "low orbit" by its period, even if its high point is above 2,000 km.
    expect(classify({ ...base, eccentricity: 0.15, periodMin: 114.6 })).toBe('leo');
  });

  it('does not match names that only contain the words', () => {
    expect(classify({ ...base, name: 'NOT STARLINK' })).toBe('leo');
    expect(classify({ ...base, name: 'NOT KUIPER' })).toBe('leo');
  });

  it('puts real satellites in the right class', () => {
    expect(classOf(byId(25544))).toBe('station');
    expect(classOf(seed.find((o) => o.OBJECT_NAME.startsWith('NAVSTAR 68'))!)).toBe('medium');
    expect(classOf(seed.find((o) => o.OBJECT_NAME.startsWith('INTELSAT 14'))!)).toBe('geo');
    // These are why "Medium orbit" needs no "and other": two low orbits with a high point above 2,000 km,
    // and an object drifting a little above the geosynchronous ring.
    expect(classOf(byId(38745))).toBe('leo');
    expect(classOf(byId(23439))).toBe('leo');
    expect(classOf(byId(47242))).toBe('geo');
    const iss = byId(25544);
    expect(periodMinutes(iss)).toBeCloseTo(92.9, 0);
    expect(apogeeKm(iss)).toBeGreaterThan(400);
  });
});
