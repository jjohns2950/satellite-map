import { describe, expect, it } from 'vitest';
import { View } from '../src/projection.ts';
import { filesFor, lineZoom, nameRule, nameStep } from '../src/zoom.ts';

const desktop = () => {
  const v = new View();
  v.resize(1440, 900, 0, 70);
  v.reset();
  return v;
};
const phone = () => {
  const v = new View();
  v.resize(390, 844, 128, 164);
  v.reset();
  return v;
};

describe('zoom rules', () => {
  it('needs no detail file for the opening view, even on a phone that opens past 2x', () => {
    expect(phone().zoom).toBeGreaterThan(2);
    for (const make of [desktop, phone]) {
      for (const projection of ['naturalEarth', 'equirectangular'] as const) {
        const v = make();
        v.setProjection(projection);
        expect(filesFor(v.detailZoom)).toEqual([]);
        v.pan(200, 50);
        expect(filesFor(v.detailZoom)).toEqual([]);
      }
    }
  });

  it('asks for each file at the zoom it is named for', () => {
    const v = desktop();
    const at = (zoom: number) => {
      v.reset();
      v.zoomBy(zoom);
      return filesFor(v.detailZoom);
    };
    expect(at(1.99)).toEqual([]);
    expect(at(2)).toEqual(['map-2x', 'names-2x']);
    expect(at(5)).toEqual(['map-2x', 'names-2x', 'names-5x']);
    expect(at(10)).toEqual(['map-2x', 'names-2x', 'names-5x', 'map-10x', 'names-10x']);
    expect(at(20)).toHaveLength(6);
  });

  it('gives a phone detail from the first press of +, and none after a reset', () => {
    const v = phone();
    v.zoomBy(1.5);
    expect(filesFor(v.detailZoom)).toEqual(['map-2x', 'names-2x']);
    v.reset();
    expect(filesFor(v.detailZoom)).toEqual([]);
  });

  it('starts naming cities at 5x with capitals and the largest', () => {
    const city = (min: number) => ({ kind: 'city' as const, min, max: Infinity });
    const capital = { kind: 'capital' as const, min: 7, max: Infinity };
    expect(nameRule(4.99)(capital)).toBe(false);
    expect(nameRule(5)(capital)).toBe(true);
    expect(nameRule(5)(city(4))).toBe(true);
    expect(nameRule(5)(city(5))).toBe(false);
    expect(nameRule(10)(city(5))).toBe(true);
    expect(nameRule(20)(city(8))).toBe(false);
    expect(nameRule(40)(city(9))).toBe(true);
  });

  it('never drops a city as the zoom goes up', () => {
    for (const min of [1.7, 3, 4, 5, 5.6, 6, 6.7, 7, 8, 9]) {
      let shown = false;
      for (let zoom = 1; zoom <= 40; zoom += 0.5) {
        const now = nameRule(zoom)({ kind: 'city', min, max: Infinity });
        expect(now || !shown).toBe(true);
        shown = now;
      }
      expect(shown).toBe(true);
    }
  });

  it('names Taiwan from 2x to 40x, and China only while its outline is in view', () => {
    const taiwan = { kind: 'country' as const, min: 4.5, max: 8 };
    const china = { kind: 'country' as const, min: 1.7, max: 5.7 };
    expect([1, 2, 10, 40].map((z) => nameRule(z)(taiwan))).toEqual([false, true, true, true]);
    expect([1, 2, 5, 40].map((z) => nameRule(z)(china))).toEqual([false, true, true, false]);
  });

  it('keeps one choice of names between steps', () => {
    expect([1, 1.99].map(nameStep)).toEqual([null, null]);
    expect([2, 2.39, 5, 5.9, 10, 20, 40].map(nameStep)).toEqual([2, 2, 5, 5, 10, 20, 40]);
  });

  it('draws fewer lines on a phone, where the same zoom is a smaller map', () => {
    const [big, small] = [desktop(), phone()].map((v) => {
      v.zoomBy(10 / v.zoom);
      return lineZoom(v.scale);
    });
    expect(big).toBeGreaterThan(6);
    expect(small).toBeLessThan(5);
  });
});
