import { geoEquirectangularRaw, geoNaturalEarth1Raw } from 'd3-geo';
import { eciToGeodetic } from 'satellite.js';
import { describe, expect, it } from 'vitest';
import type { LonLat } from '../src/orbit.ts';
import { geodeticLat, phiFromY, splitAtEdge, View, xf, yf } from '../src/projection.ts';

describe('splitting tracks at the date line', () => {
  it('leaves a track that does not cross alone', () => {
    expect(splitAtEdge([[10, 0], [20, 5], [30, 10]])).toEqual([[[10, 0], [20, 5], [30, 10]]]);
  });

  it('splits an eastward crossing and meets the edge on both sides', () => {
    expect(splitAtEdge([[170, 0], [-170, 10]])).toEqual([[[170, 0], [180, 5]], [[-180, 5], [-170, 10]]]);
  });

  it('splits a westward crossing', () => {
    expect(splitAtEdge([[-170, 10], [170, 0]])).toEqual([[[-170, 10], [-180, 5]], [[180, 5], [170, 0]]]);
  });

  it('never draws a segment wider than the real step', () => {
    const pts: LonLat[] = Array.from({ length: 400 }, (_, i) => [((i * 7.3 + 180) % 360) - 180, Math.sin(i / 9) * 60]);
    for (const center of [0, 45, -120, 179.99]) {
      for (const seg of splitAtEdge(pts, center)) {
        for (let i = 1; i < seg.length; i++) expect(Math.abs(seg[i][0] - seg[i - 1][0])).toBeLessThan(7.31);
      }
    }
  });

  it('handles a point exactly on the date line from either side', () => {
    expect(splitAtEdge([[179, 0], [180, 0], [-179, 0]])).toEqual([
      [[179, 0], [180, 0], [180, 0]],
      [[-180, 0], [-179, 0]],
    ]);
    expect(splitAtEdge([[-179, 0], [-180, 0], [179, 0]])).toEqual([
      [[-179, 0], [-180, 0], [-180, 0]],
      [[180, 0], [179, 0]],
    ]);
  });

  it('splits at the map edge when the map is turned', () => {
    // Centered on 90 E, the edge is at 90 W and the date line is an ordinary place.
    expect(splitAtEdge([[170, 0], [-170, 0]], 90)).toHaveLength(1);
    expect(splitAtEdge([[-100, 0], [-80, 0]], 90)).toHaveLength(2);
  });

  it('breaks the line at failed samples', () => {
    expect(splitAtEdge([[0, 0], [1, 0], [NaN, NaN], [3, 0], [4, 0]])).toHaveLength(2);
  });
});

describe('projection', () => {
  it('matches d3-geo', () => {
    for (let lat = -90; lat <= 90; lat += 7.5) {
      for (let lon = -180; lon <= 180; lon += 30) {
        const [l, p] = [(lon * Math.PI) / 180, (lat * Math.PI) / 180];
        const [nx, ny] = geoNaturalEarth1Raw(l, p);
        expect(l * xf('naturalEarth', p)).toBeCloseTo(nx, 12);
        expect(yf('naturalEarth', p)).toBeCloseTo(ny, 12);
        const [ex, ey] = geoEquirectangularRaw(l, p);
        expect(l * xf('equirectangular', p)).toBeCloseTo(ex, 12);
        expect(yf('equirectangular', p)).toBeCloseTo(ey, 12);
      }
    }
  });

  it('inverts latitude', () => {
    for (const p of ['naturalEarth', 'equirectangular'] as const) {
      for (let phi = -1.5; phi <= 1.5; phi += 0.1) expect(phiFromY(p, yf(p, phi))).toBeCloseTo(phi, 9);
    }
  });

  it('agrees with satellite.js on geodetic latitude to within a metre', () => {
    for (const r of [6700, 7500, 26560, 42164]) {
      for (let lat = -89; lat <= 89; lat += 8.9) {
        const a = (lat * Math.PI) / 180;
        const p = { x: r * Math.cos(a) * 0.6, y: r * Math.cos(a) * 0.8, z: r * Math.sin(a) };
        expect(geodeticLat(p.x, p.y, p.z)).toBeCloseTo(eciToGeodetic(p, 0).latitude, 7);
      }
    }
  });
});

describe('view', () => {
  const make = () => {
    const v = new View();
    v.resize(1440, 900, 0, 80);
    return v;
  };

  it('wraps when panned past the date line', () => {
    const v = make();
    for (let i = 0; i < 50; i++) v.pan(-100, 0);
    expect(Math.abs(v.centerLon)).toBeLessThanOrEqual(Math.PI);
  });

  it('keeps the point under the pointer still while zooming', () => {
    const v = make();
    v.zoomBy(4);
    const where = () => {
      const phi = phiFromY(v.projection, (v.cy - 300) / v.scale);
      return [phi, v.centerLon + (900 - v.cx) / (v.scale * xf(v.projection, phi))];
    };
    const before = where();
    v.zoomBy(1.7, 900, 300);
    const after = where();
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it('cannot be dragged off the map', () => {
    const v = make();
    v.zoomBy(5);
    v.pan(0, 1e6);
    expect(v.cy - v.scale * yf(v.projection, Math.PI / 2)).toBeLessThanOrEqual(0.001);
    v.pan(0, -1e6);
    expect(v.cy + v.scale * yf(v.projection, Math.PI / 2)).toBeGreaterThanOrEqual(820 - 0.001);
  });
});
