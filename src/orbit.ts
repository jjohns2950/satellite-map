import { eciToGeodetic, gstime, jday, json2satrec, sgp4, sunPos, type SatRec } from 'satellite.js';
import type { Omm } from './omm.ts';

const DEG = 180 / Math.PI;
const MINUTES_PER_DAY = 1440;

export const toSatrec = (o: Omm): SatRec => json2satrec(o);

/**
 * Propagates every satellite to one instant and writes Earth-fixed x, y, z in km into `out`.
 * Failed satellites get NaN. Returns the number of good ones per class.
 */
export function propagateAll(
  satrecs: readonly (SatRec | null)[],
  classes: Uint8Array,
  timeMs: number,
  out: Float32Array,
  classCount: number,
): { counts: number[]; dropped: number } {
  const jd = jday(new Date(timeMs));
  const gmst = gstime(jd);
  const c = Math.cos(gmst);
  const s = Math.sin(gmst);
  const counts = new Array<number>(classCount).fill(0);
  let dropped = 0;
  for (let i = 0; i < satrecs.length; i++) {
    const rec = satrecs[i];
    const p = rec ? sgp4(rec, (jd - rec.jdsatepoch) * MINUTES_PER_DAY)?.position : null;
    const j = i * 3;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
      out[j] = p.x * c + p.y * s;
      out[j + 1] = p.y * c - p.x * s;
      out[j + 2] = p.z;
      counts[classes[i]]++;
    } else {
      out[j] = out[j + 1] = out[j + 2] = NaN;
      dropped++;
    }
  }
  return { counts, dropped };
}

export interface SatState {
  lat: number;
  lon: number;
  altKm: number;
  /** Inertial speed, the usual meaning of orbital speed. */
  speedKmS: number;
}

/** Exact state of one satellite, in degrees and km, or null if the orbit model fails. */
export function stateAt(rec: SatRec, timeMs: number): SatState | null {
  const jd = jday(new Date(timeMs));
  const r = sgp4(rec, (jd - rec.jdsatepoch) * MINUTES_PER_DAY);
  if (!r) return null;
  const g = eciToGeodetic(r.position, gstime(jd));
  const { x, y, z } = r.velocity;
  const state = {
    lat: g.latitude * DEG,
    lon: g.longitude * DEG,
    altKm: g.height,
    speedKmS: Math.sqrt(x * x + y * y + z * z),
  };
  return Object.values(state).every(Number.isFinite) ? state : null;
}

/** Distance between two satellites in km, or infinity if the orbit model fails for either. */
export function distanceKm(a: SatRec, b: SatRec, timeMs: number): number {
  const jd = jday(new Date(timeMs));
  const p = sgp4(a, (jd - a.jdsatepoch) * MINUTES_PER_DAY)?.position;
  const q = sgp4(b, (jd - b.jdsatepoch) * MINUTES_PER_DAY)?.position;
  if (!p || !q) return Infinity;
  const d = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
  return Number.isFinite(d) ? d : Infinity;
}

export type LonLat = [lon: number, lat: number];

/** Ground track from `from` to `to`, sampled evenly in time. Failed samples are NaN and break the line. */
export function groundTrack(rec: SatRec, from: number, to: number, samples: number): LonLat[] {
  return Array.from({ length: samples + 1 }, (_, i): LonLat => {
    const st = stateAt(rec, from + ((to - from) * i) / samples);
    return st ? [st.lon, st.lat] : [NaN, NaN];
  });
}

/** Point on Earth with the Sun directly overhead, in degrees. */
export function subsolarPoint(timeMs: number): LonLat {
  const jd = jday(new Date(timeMs));
  const { rtasc, decl } = sunPos(jd);
  return [wrap180((rtasc - gstime(jd)) * DEG), decl * DEG];
}

/** Wraps degrees into [-180, 180). */
export const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
