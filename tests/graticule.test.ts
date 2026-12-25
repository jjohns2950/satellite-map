import { describe, expect, it } from 'vitest';
import { clearOfPanels, gridStep, latLabel, lonLabel, visibleGrid } from '../src/graticule.ts';
import { View } from '../src/projection.ts';

const make = (width = 1440, height = 900) => {
  const v = new View();
  v.resize(width, height, 0, 70);
  return v;
};

describe('latitude and longitude grid', () => {
  it('writes degree labels', () => {
    expect([30, 0, -60].map(latLabel)).toEqual(['30°N', '0°', '60°S']);
    expect([0, 90, -150, 180, -180, 210, -190].map(lonLabel)).toEqual(['0°', '90°E', '150°W', '180°', '180°', '150°W', '170°E']);
  });

  it('shows the whole world at 30 degrees when zoomed out', () => {
    const g = visibleGrid(make());
    expect(g.step).toBe(30);
    expect(g.lats).toEqual([-60, -30, 0, 30, 60]);
    expect(g.lons.map((l) => lonLabel(l.lon))).toEqual([
      '180°', '150°W', '120°W', '90°W', '60°W', '30°W', '0°', '30°E', '60°E', '90°E', '120°E', '150°E', '180°',
    ]);
  });

  it('uses closer lines as the map gets bigger, never under 80 px apart', () => {
    let last = 90;
    for (let scale = 100; scale < 12_000; scale *= 1.1) {
      const step = gridStep(scale);
      expect(step).toBeLessThanOrEqual(last);
      expect(360 % step).toBe(0);
      expect((step * Math.PI * scale) / 180).toBeGreaterThanOrEqual(80);
      last = step;
    }
    expect(last).toBe(1);
  });

  it('keeps labels right across the date line', () => {
    const v = make();
    v.zoomBy(8);
    v.centerOn(180, 0);
    const g = visibleGrid(v);
    const labels = g.lons.map((l) => lonLabel(l.lon));
    expect(labels).toContain('180°');
    expect(labels.some((l) => l.endsWith('E'))).toBe(true);
    expect(labels.some((l) => l.endsWith('W'))).toBe(true);
    for (let i = 1; i < g.lons.length; i++) expect(g.lons[i].rel - g.lons[i - 1].rel).toBeCloseTo(g.step, 9);
  });

  it('lists only what is on screen when zoomed in', () => {
    const v = make();
    v.zoomBy(40);
    v.centerOn(13.4, 52.5);
    const g = visibleGrid(v);
    expect(g.step).toBe(1);
    expect(g.lats).toContain(52);
    expect(g.lats.length).toBeLessThan(12);
    expect(g.lons.length).toBeLessThan(25);
  });

  it('reaches the left edge when the details push the middle of the map to the right', () => {
    const v = make(844, 390);
    v.zoomBy(6);
    v.setCover(0, 290);
    const g = visibleGrid(v);
    const x = (rel: number) => v.cx + (v.scale * rel * Math.PI) / 180;
    expect(x(g.lons[0].rel)).toBeLessThan((v.scale * g.step * Math.PI) / 180);
  });

  it('moves labels beside an open panel, and drops them behind a full-width one', () => {
    const side = { left: 12, right: 244, top: 12, bottom: 332 };
    const details = { left: 1160, right: 1428, top: 12, bottom: 305 };
    expect(clearOfPanels(5, 100, 28, 720, [side, details])).toBe(250);
    expect(clearOfPanels(1407, 100, 28, 720, [side, details])).toBe(1126);
    expect(clearOfPanels(5, 500, 28, 720, [side, details])).toBe(5);
    expect(clearOfPanels(5, 550, 28, 195, [{ left: 8, right: 382, top: 482, bottom: 672 }])).toBeNull();
  });
});
