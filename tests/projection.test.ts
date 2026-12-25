import { geoEquirectangularRaw, geoNaturalEarth1Raw } from 'd3-geo';
import { eciToGeodetic } from 'satellite.js';
import { describe, expect, it } from 'vitest';
import { groundTrack, toSatrec, type LonLat } from '../src/orbit.ts';
import { geodeticLat, phiFromY, splitAtEdge, View, xf, yf } from '../src/projection.ts';
import { byId, seedTime } from './helpers.ts';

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

  describe('on a phone with the details panel open', () => {
    const phone = () => {
      const v = new View();
      v.resize(390, 844, 128, 164);
      v.reset();
      return v;
    };

    it('does not rescale or move the map when the panel opens', () => {
      const v = phone();
      v.zoomBy(2);
      const before = [v.scale, v.cy, v.centerLon];
      v.setCover(200);
      expect([v.scale, v.cy, v.centerLon]).toEqual(before);
    });

    it('reveals a satellite the panel would cover, moving no more than needed', () => {
      const v = phone();
      v.setCover(200);
      const [x0, y0] = v.project(20, -60);
      expect(v.isClear(x0, y0)).toBe(false);
      v.reveal(20, -60);
      const [x, y] = v.project(20, -60);
      expect(v.isClear(x, y)).toBe(true);
      expect(x).toBeCloseTo(x0, 6);
      expect(y).toBeCloseTo(844 - 164 - 200 - 28, 6);
      const version = v.version;
      v.reveal(20, -60);
      expect(v.version).toBe(version);
    });

    it.each([[0, 0], [130, 51], [-75, -51], [179.9, 80], [-179.9, -85]])(
      'keeps %d, %d in view while zooming around it',
      (lon, lat) => {
        const v = phone();
        v.setCover(200);
        v.centerOn(lon, lat);
        for (const factor of [1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) {
          v.zoomBy(factor, ...v.project(lon, lat));
          expect(v.isClear(...v.project(lon, lat))).toBe(true);
        }
      },
    );

    it('keeps a satellite clear of the panel on a 664 px tall phone, where the panel leaves 64 px of map', () => {
      const v = new View();
      v.resize(390, 664, 128, 164);
      v.reset();
      v.setCover(301);
      v.reveal(4, 7);
      const [, y] = v.project(4, 7);
      expect(y).toBeGreaterThanOrEqual(128 + 28);
      expect(y).toBeLessThanOrEqual(664 - 164 - 301 - 8);
    });

    it('lets the whole map fit in what the panel leaves, and only while it is open', () => {
      const v = phone();
      v.setCover(844 - 128 - 164 - 150);
      v.zoomBy(0.01);
      expect(v.zoom).toBeLessThan(1);
      for (const lat of [-90, 90]) expect(v.isClear(...v.project(0, lat))).toBe(true);
      v.setCover(0);
      expect(v.zoom).toBe(1);
    });

    it('always leaves some map showing on a short screen', () => {
      const v = new View();
      v.resize(700, 420, 128, 150);
      v.setCover(400);
      expect(v.isClear(350, 128 + 50)).toBe(true);
    });
  });

  describe('showing a whole orbit', () => {
    /** The last orbit and the next one, as the map draws them. */
    const orbit = (id: number, minutes: number) => {
      const rec = toSatrec(byId(id));
      const track = [-1, 1].flatMap((way) => groundTrack(rec, seedTime, seedTime + way * minutes * 60_000, 360));
      return { track, at: track[0] };
    };
    const iss = orbit(25544, 93);
    const geosynchronous = orbit(41866, 1436); // GOES 16

    const upright = () => {
      const v = new View();
      v.resize(390, 844, 64, 80);
      v.reset();
      v.setCover(130);
      return v;
    };
    const sideways = (width = 844, height = 390) => {
      const v = new View();
      v.resize(width, height, 0, 50);
      v.reset();
      v.setCover(0, 290);
      return v;
    };

    it('does not fit on a phone at the opening zoom', () => {
      expect(upright().shows(iss.track)).toBe(false);
    });

    it.each([
      ['upright', upright],
      ['sideways', sideways],
      ['small and sideways', () => sideways(568, 320)],
    ])('fits it in the clear part of a phone held %s', (_, make) => {
      const v = make();
      v.fit(iss.track, iss.at);
      expect(v.shows(iss.track)).toBe(true);
      expect(v.project(...iss.at)[0]).toBeCloseTo(v.cx, 6);
    });

    it('fits it from any zoom and with either projection', () => {
      const v = upright();
      v.setProjection('equirectangular');
      v.zoomBy(10);
      v.fit(iss.track, iss.at);
      expect(v.shows(iss.track)).toBe(true);
    });

    it('never zooms in, so a small orbit only moves to the middle', () => {
      const v = upright();
      const { zoom } = v;
      v.fit(geosynchronous.track, geosynchronous.at);
      expect(v.zoom).toBe(zoom);
      expect(v.shows(geosynchronous.track)).toBe(true);
    });

    it('ignores times at which the orbit model fails', () => {
      const v = upright();
      v.fit([[NaN, NaN], ...iss.track], iss.at);
      expect(Number.isFinite(v.scale) && Number.isFinite(v.cy)).toBe(true);
      expect(v.shows([[NaN, NaN], ...iss.track])).toBe(true);
    });

    const place = (v: View) => [v.zoom, v.centerLon, v.cy];
    const close = (v: View) => {
      v.setCover(0);
      v.unfit();
    };

    it('puts the map back when the details close, even after a second satellite', () => {
      const v = new View();
      v.resize(390, 844, 64, 80);
      v.reset();
      v.pan(-70, 20);
      const before = place(v);
      v.setCover(130);
      v.fit(iss.track, iss.at);
      v.reveal(...geosynchronous.at);
      v.fit(geosynchronous.track, geosynchronous.at);
      close(v);
      place(v).forEach((n, i) => expect(n).toBeCloseTo(before[i], 6));
    });

    it.each([
      ['drags', (v: View) => v.pan(30, 0)],
      ['zooms', (v: View) => v.zoomBy(1.5)],
      ['resets', (v: View) => v.reset()],
    ])('leaves the map alone on closing if the user %s it meanwhile', (_, move) => {
      const v = upright();
      v.fit(iss.track, iss.at);
      move(v);
      const { zoom, centerLon } = v;
      close(v);
      expect([v.zoom, v.centerLon]).toEqual([zoom, centerLon]);
    });
  });

  describe('on a phone held sideways', () => {
    const make = () => {
      const v = new View();
      v.resize(844, 390, 0, 50);
      v.reset();
      return v;
    };

    it('keeps places where they are when the panel opens on the left', () => {
      const v = make();
      v.zoomBy(3);
      const before = v.project(20, 0);
      v.setCover(0, 290);
      expect(v.cx).toBe((844 + 290) / 2);
      expect(v.project(20, 0)[0]).toBeCloseTo(before[0], 6);
    });

    it('keeps the orbit out from under a notch on the right', () => {
      const v = make();
      v.setCover(0, 290, 47);
      expect(v.cx).toBe((844 - 47 + 290) / 2);
      v.fit([[179.9, 0], [-179.9, 0]], [0, 0]);
      expect(v.project(179.9, 0)[0]).toBeLessThanOrEqual(844 - 47);
      expect(v.project(-179.9, 0)[0]).toBeGreaterThanOrEqual(290);
      expect(v.isClear(844 - 20, 170)).toBe(false);
    });

    it('reveals a satellite the panel would cover', () => {
      const v = make();
      v.zoomBy(3);
      v.setCover(0, 290);
      const [x, y] = [100, 170];
      const phi = phiFromY(v.projection, (v.cy - y) / v.scale);
      const lon = ((v.centerLon + (x - v.cx) / (v.scale * xf(v.projection, phi))) * 180) / Math.PI;
      expect(v.isClear(x, y)).toBe(false);
      v.reveal(lon, (phi * 180) / Math.PI);
      expect(v.project(lon, (phi * 180) / Math.PI)[0]).toBeCloseTo(290 + 28, 6);
    });
  });

  describe('when a phone is turned', () => {
    it('keeps to the opening view, whose zoom depends on the shape of the screen', () => {
      const v = new View();
      v.resize(390, 844, 64, 80);
      v.reset();
      const { zoom } = v;
      expect(zoom).toBeGreaterThan(1.4);
      v.resize(844, 390, 0, 50);
      expect(v.zoom).toBe(1);
      expect(v.detailZoom).toBe(1);
      v.resize(390, 844, 64, 80);
      expect(v.zoom).toBe(zoom);
    });

    it('keeps to it through every size on the way', () => {
      const v = new View();
      v.resize(390, 664, 64, 99);
      v.reset();
      const { zoom } = v;
      v.resize(750, 342, 64, 99);
      v.resize(750, 342, 0, 75);
      v.resize(390, 664, 0, 75);
      v.resize(390, 664, 64, 99);
      expect(v.zoom).toBe(zoom);
    });

    it('keeps a zoom the user chose', () => {
      const v = new View();
      v.resize(390, 844, 64, 80);
      v.reset();
      v.zoomBy(3);
      const { zoom } = v;
      v.resize(844, 390, 0, 50);
      expect(v.zoom).toBe(zoom);
    });
  });
});
