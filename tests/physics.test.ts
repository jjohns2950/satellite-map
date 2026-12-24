import { describe, expect, it } from 'vitest';
import { CLASSES, CLASS_INDEX } from '../src/classes.ts';
import { classOf, periodMinutes } from '../src/omm.ts';
import { propagateAll, stateAt, subsolarPoint, toSatrec, wrap180 } from '../src/orbit.ts';
import { geodeticLat } from '../src/projection.ts';
import { byId, seed, seedTime } from './helpers.ts';

const MIN = 60_000;
const sample = (id: number, hours: number, stepMin: number) => {
  const rec = toSatrec(byId(id));
  return Array.from({ length: (hours * 60) / stepMin + 1 }, (_, i) => stateAt(rec, seedTime + i * stepMin * MIN)!);
};

describe('physics', () => {
  it('the ISS stays within 52 degrees of the equator at 370-460 km', () => {
    const s = sample(25544, 24, 1);
    const lats = s.map((p) => Math.abs(p.lat));
    const alts = s.map((p) => p.altKm);
    console.log(`ISS: max |lat| ${Math.max(...lats).toFixed(2)}, altitude ${Math.min(...alts).toFixed(1)}-${Math.max(...alts).toFixed(1)} km, speed ${s[0].speedKmS.toFixed(2)} km/s`);
    expect(Math.max(...lats)).toBeLessThan(52);
    expect(Math.max(...lats)).toBeGreaterThan(51);
    expect(Math.min(...alts)).toBeGreaterThan(370);
    expect(Math.max(...alts)).toBeLessThan(460);
  });

  it('a GPS satellite is near 20,200 km', () => {
    const o = seed.find((x) => x.OBJECT_NAME.startsWith('NAVSTAR 68'))!;
    const alts = sample(o.NORAD_CAT_ID, 12, 5).map((p) => p.altKm);
    const mean = alts.reduce((a, b) => a + b) / alts.length;
    console.log(`${o.OBJECT_NAME}: mean altitude ${mean.toFixed(0)} km, range ${Math.min(...alts).toFixed(0)}-${Math.max(...alts).toFixed(0)}`);
    expect(Math.abs(mean - 20200)).toBeLessThan(150);
  });

  it('a geostationary satellite is near 35,786 km and barely moves', () => {
    const o = seed.find((x) => x.OBJECT_NAME.startsWith('GOES 19'))!;
    const s = sample(o.NORAD_CAT_ID, 24, 10);
    const alts = s.map((p) => p.altKm);
    const mean = alts.reduce((a, b) => a + b) / alts.length;
    const drift = Math.max(...s.map((p) => Math.hypot(wrap180(p.lon - s[0].lon), p.lat - s[0].lat)));
    console.log(`${o.OBJECT_NAME}: mean altitude ${mean.toFixed(0)} km, moves ${drift.toFixed(3)} degrees in 24 h`);
    expect(Math.abs(mean - 35786)).toBeLessThan(50);
    expect(drift).toBeLessThan(0.2);
  });

  it('puts the Sun overhead at the right place', () => {
    // Around the solstice the Sun is near 23.4 S, and over Greenwich at about 12:00 UTC.
    const [lon, lat] = subsolarPoint(Date.UTC(2026, 11, 21, 12));
    expect(lat).toBeCloseTo(-23.43, 1);
    expect(Math.abs(lon)).toBeLessThan(1);
  });
});

describe('propagating the whole catalog', () => {
  const recs = seed.map(toSatrec);
  const classes = Uint8Array.from(seed, (o) => CLASS_INDEX[classOf(o)]);
  const run = (t: number) => {
    const out = new Float32Array(seed.length * 3);
    return { out, ...propagateAll(recs, classes, t, out, CLASSES.length) };
  };

  it('gives a position for nearly every satellite and counts the rest', () => {
    const { counts, dropped, out } = run(seedTime);
    const total = counts.reduce((a, b) => a + b);
    console.log(`${total} propagated, ${dropped} dropped; ${CLASSES.map((c, i) => `${c.label} ${counts[i]}`).join(', ')}`);
    expect(total + dropped).toBe(seed.length);
    expect(dropped).toBeLessThan(seed.length * 0.01);
    let nan = 0;
    for (let i = 0; i < out.length; i += 3) if (Number.isNaN(out[i])) nan++;
    expect(nan).toBe(dropped);
  });

  it('counts a broken record as dropped', () => {
    const bad = toSatrec({ ...byId(25544), MEAN_MOTION: NaN });
    const out = new Float32Array(9);
    const r = propagateAll([null, bad, recs[0]], new Uint8Array(3), seedTime, out, 1);
    expect(r).toEqual({ counts: [1], dropped: 2 });
  });

  it('interpolating between updates matches the exact position, even at 60x', () => {
    const step = 60_000; // one real second at 60x
    const a = run(seedTime).out;
    const b = run(seedTime + step).out;
    let worst = 0;
    for (let i = 0; i < seed.length; i += 7) {
      const st = stateAt(recs[i], seedTime + step / 2);
      if (!st) continue;
      const [x, y, z] = [0, 1, 2].map((k) => (a[i * 3 + k] + b[i * 3 + k]) / 2);
      if (Number.isNaN(x)) continue;
      const lat = (geodeticLat(x, y, z) * 180) / Math.PI;
      const lon = (Math.atan2(y, x) * 180) / Math.PI;
      const err = Math.hypot(lat - st.lat, wrap180(lon - st.lon) * Math.cos((st.lat * Math.PI) / 180));
      worst = Math.max(worst, err);
    }
    console.log(`worst interpolation error at 60x: ${worst.toFixed(4)} degrees`);
    expect(worst).toBeLessThan(0.05);
  });

  it('has plausible periods', () => {
    expect(seed.every((o) => periodMinutes(o) > 80)).toBe(true);
  });
});
