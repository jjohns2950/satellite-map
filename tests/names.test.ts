import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DetailStore } from '../src/detail.ts';
import type { Box } from '../src/graticule.ts';
import { byImportance, NameLayer, placeNames, readNames, type Name, type PlacedName } from '../src/names.ts';
import { View, type ProjectionName } from '../src/projection.ts';
import { nameRule } from '../src/zoom.ts';

const load = (file: string) => readNames(JSON.parse(readFileSync(`src/detail/${file}.json`, 'utf8')));
const NAMES = ['names-2x', 'names-5x', 'names-10x', 'names-20x'].flatMap(load).sort(byImportance);
const measure = (text: string) => text.length * 6;

const make = (width: number, projection: ProjectionName, zoom: number) => {
  const v = new View();
  if (width > 720) v.resize(width, 900, 0, 70);
  else v.resize(width, 844, 128, 164);
  v.setProjection(projection);
  v.reset();
  v.zoomBy(zoom / v.zoom);
  return v;
};
const place = (v: View, names: readonly Name[] = NAMES) =>
  placeNames(names, { projection: v.projection, scale: v.scale, zoom: v.zoom, viewWidth: v.width, measure });
const onScreen = (v: View, { name, box }: PlacedName): Box => {
  const [x, y] = v.project(name.lon, name.lat);
  return { left: x + box.left, right: x + box.right, top: y + box.top, bottom: y + box.bottom };
};
const touch = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const inView = (v: View, b: Box) => b.right > 0 && b.left < v.width && b.bottom > 0 && b.top < v.height;

const city = (text: string, lon: number, lat: number, rank: number): Name => {
  return { text, kind: 'city', lon, lat, min: rank, max: Infinity, rank, weight: 1 };
};

describe('place name data', () => {
  it('has every populated place once, with all national capitals in the first file', () => {
    const cities = NAMES.filter((n) => n.kind === 'city' || n.kind === 'capital');
    expect(cities).toHaveLength(7342);
    expect(load('names-5x').filter((n) => n.kind === 'capital')).toHaveLength(200);
    expect(cities.filter((n) => n.kind === 'capital')).toHaveLength(200);
  });

  it('puts places where they are', () => {
    const at = (text: string, kind: string) => {
      const { lon, lat } = NAMES.find((n) => n.text === text && n.kind === kind)!;
      return [lon, lat];
    };
    expect(at('Taipei', 'capital')).toEqual([121.57, 25.04]);
    // Natural Earth's own outline would put this one on the tip of Taiwan.
    expect(at('Luzon Strait', 'sea')).toEqual([120.9, 20.6]);
  });

  it('names countries and territories, but not reefs or leased bases', () => {
    const named = new Set(NAMES.filter((n) => n.kind === 'country').map((n) => n.text));
    for (const text of ['Taiwan', 'Palestine', 'W. Sahara', 'Antarctica', 'Kosovo', 'Greenland']) expect(named).toContain(text);
    for (const text of ['Scarborough Reef', 'Spratly Is.', 'Baikonur']) expect(named).not.toContain(text);
  });
});

describe('placing names', () => {
  const cases = [1440, 390].flatMap((width) =>
    (['naturalEarth', 'equirectangular'] as const).flatMap((p) => [2.5, 5, 10, 20, 40].map((z) => [width, p, z] as const)),
  );

  it.each(cases)('never overlaps names at %d px, %s, %dx, wherever the map is centered', (width, projection, zoom) => {
    const v = make(width, projection, zoom);
    const placed = place(v);
    expect(placed.length).toBeGreaterThan(30);
    for (const [lon, lat] of [[121, 24], [5, 49], [-76, 39], [180, -17], [-179, 66], [20, -30], [90, 75]]) {
      v.centerOn(lon, lat);
      const boxes = placed.map((p) => onScreen(v, p)).filter((b) => inView(v, b));
      for (let i = 0; i < boxes.length; i++) {
        for (let j = 0; j < i; j++) expect(touch(boxes[i], boxes[j])).toBe(false);
      }
    }
  });

  it('leaves a name out only when a more important one is in the way', () => {
    const v = make(1440, 'equirectangular', 10);
    v.centerOn(8, 50);
    const placed = place(v);
    const shown = new Set(placed.map((p) => p.name));
    const lost = NAMES.filter(nameRule(v.zoom)).filter((n) => !shown.has(n));
    expect(lost.length).toBeGreaterThan(50);
    for (const name of lost) {
      const [x, y] = v.project(name.lon, name.lat);
      const width = measure(name.text);
      // Its first choice of place: beside the marker for a city, centered otherwise.
      const isCity = name.kind === 'city' || name.kind === 'capital';
      const box = isCity
        ? { left: x - 11, right: x + 6 + width + 7, top: y - 11, bottom: y + 11 }
        : { left: x - width / 2 - 7, right: x + width / 2 + 7, top: y - 12, bottom: y + 12 };
      const rivals = placed.filter((p) => touch(onScreen(v, p), box));
      expect(rivals.some((p) => byImportance(p.name, name) < 0)).toBe(true);
    }
  });

  it('keeps the more important of two names, and moves the other beside its marker if that fits', () => {
    const v = make(1440, 'naturalEarth', 20);
    const [big, small] = [city('Big', 10, 50, 1), city('Small', 10, 50, 5)];
    expect(place(v, [big, small]).map((p) => p.name)).toEqual([big]);
    const west = city('West', 9.7, 50, 5);
    const placed = place(v, [big, west]);
    expect(placed.map((p) => p.name)).toEqual([big, west]);
    expect(placed[1].textX).toBeLessThan(0);
  });

  it('names a country before a territory beside it', () => {
    const order = NAMES.map((n) => n.text);
    for (const text of ['Hong Kong', 'Macao']) expect(order.indexOf('Taiwan')).toBeLessThan(order.indexOf(text));
    for (const projection of ['naturalEarth', 'equirectangular'] as const) {
      expect(place(make(390, projection, 8)).map((p) => p.name.text)).toContain('Taiwan');
    }
  });

  it('sees neighbours across the date line', () => {
    const v = make(1440, 'naturalEarth', 5);
    const names = [city('East of it', -179.5, -17, 1), city('West of it', 179.5, -17, 2)];
    const boxes = place(v, names).map((p) => {
      v.centerOn(180, -17);
      return onScreen(v, p);
    });
    expect(boxes).toHaveLength(2);
    expect(touch(boxes[0], boxes[1])).toBe(false);
  });
});

describe('names on screen', () => {
  const letters = { measureText: (text: string) => ({ width: text.length * 6 }) } as unknown as CanvasRenderingContext2D;
  const layerFor = (v: View) => {
    const layer = new NameLayer(letters, v, { names: NAMES, version: 1 } as DetailStore);
    return { show: (over: Box[] = []) => (layer.update(over), (layer as unknown as { visible: PlacedName[] }).visible) };
  };

  it.each(['naturalEarth', 'equirectangular'] as const)('neither blinks nor changes sides while panning in %s', (projection) => {
    for (const zoom of [3, 8, 20, 40]) {
      const v = make(1440, projection, zoom);
      v.centerOn(8, 50);
      const { show } = layerFor(v);
      let before = new Set(show());
      for (let i = 0; i < 60; i++) {
        v.pan(Math.sin(i / 7) * 15, Math.cos(i / 9) * 8);
        const now = new Set(show());
        for (const p of before) if (inView(v, onScreen(v, p))) expect(now.has(p)).toBe(true);
        for (const p of now) expect(before.has(p) || !fullyInside(v, onScreen(v, p))).toBe(true);
        before = now;
      }
    }
  });
  // A name may only arrive from off screen, so on its first frame it can be no deeper than one step.
  const fullyInside = (v: View, b: Box) => b.left > 25 && b.right < v.width - 25 && b.top > 25 && b.bottom < v.height - 25;

  it('gives way to labels and panels, and comes back when they go', () => {
    const v = make(1440, 'naturalEarth', 10);
    v.centerOn(8, 50);
    const { show } = layerFor(v);
    const all = show();
    const label = onScreen(v, all[0]);
    const panel = { left: 12, right: 244, top: 12, bottom: 332 };
    const some = show([label, panel]);
    expect(some).not.toContain(all[0]);
    for (const p of some) {
      expect(touch(onScreen(v, p), label)).toBe(false);
      expect(touch(onScreen(v, p), panel)).toBe(false);
    }
    // Nothing else moves into the space, so a satellite's label passing by causes no reshuffle.
    expect(some.every((p) => all.includes(p))).toBe(true);
    expect(show()).toEqual(all);
  });

  it('shows no names at the opening view', () => {
    const v = new View();
    v.resize(390, 844, 128, 164);
    v.reset();
    expect(layerFor(v).show()).toEqual([]);
  });
});
