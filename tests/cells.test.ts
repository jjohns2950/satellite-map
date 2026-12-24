import { readFileSync } from 'node:fs';
import { geoNaturalEarth1 } from 'd3-geo';
import { describe, expect, it } from 'vitest';
import { decode, readCells, traceCells, type Cell, type CellRow } from '../src/cells.ts';
import { View } from '../src/projection.ts';

const load = (file: string) => JSON.parse(readFileSync(`src/detail/${file}.json`, 'utf8')) as Record<string, CellRow[]>;
const FILES = { 'map-2x': load('map-2x'), 'map-10x': load('map-10x') };

const make = (zoom: number, lon: number, lat: number, projection: View['projection'] = 'naturalEarth') => {
  const v = new View();
  v.resize(1440, 900, 0, 70);
  v.setProjection(projection);
  v.reset();
  v.zoomBy(zoom);
  v.centerOn(lon, lat);
  return v;
};

/** Collects a traced path as lists of points. */
function trace(v: View, cells: Cell[], maxZoom = Infinity, kind: Parameters<typeof traceCells>[4] = 'area') {
  const paths: [number, number][][] = [];
  const ctx = {
    moveTo: (x: number, y: number) => paths.push([[x, y]]),
    lineTo: (x: number, y: number) => paths.at(-1)!.push([x, y]),
  };
  traceCells(ctx as unknown as CanvasRenderingContext2D, v, cells, maxZoom, kind);
  return paths;
}

/** Whether filling the paths, as a canvas does by default, would color a point. */
function isFilled(paths: [number, number][][], [px, py]: [number, number]) {
  let winding = 0;
  for (const path of paths) {
    path.forEach(([bx, by], i) => {
      const [ax, ay] = path[(i + path.length - 1) % path.length];
      if (ay > py !== by > py && px < ax + ((py - ay) / (by - ay)) * (bx - ax)) winding += by > ay ? 1 : -1;
    });
  }
  return winding !== 0;
}

describe('map pieces', () => {
  it('decodes steps from the corner of a cell', () => {
    // 0 0, then 1 -1, then 16 0: "A" is 0, "C" is 1, "D" is -1 and "gB" is 16.
    const { x, y, ends } = decode('AACDgBA CC', 120, 11);
    expect([...x]).toEqual([12000, 12001, 12017, 12001]);
    expect([...y]).toEqual([2000, 1999, 1999, 2001]);
    expect(ends).toEqual([3, 4]);
  });

  it('stays inside its cells, give or take the overlap', () => {
    for (const file of Object.values(FILES)) {
      for (const rows of Object.values(file)) {
        for (const [col, row, , outlines] of rows) {
          const { x, y } = decode(outlines, col * 10 - 180, row);
          for (let i = 0; i < x.length; i++) {
            if (Math.abs(x[i] - (col * 1000 - 17500)) > 502 || Math.abs(y[i] - (row * 1000 - 8500)) > 502) {
              throw new Error(`cell ${col}, ${row} reaches ${x[i]}, ${y[i]}`);
            }
          }
        }
      }
    }
  });

  // Includes both sides of the date line, a pole, and seas enclosed by land.
  const places: [string, number, number, boolean][] = [
    ['Taipei', 121.5, 25, true],
    ['Taiwan Strait', 119.5, 24.3, false],
    ['Paris', 2.35, 48.9, true],
    ['North Sea', 3, 56, false],
    ['Atlantic', -40, 30, false],
    ['Caspian Sea', 51, 41.5, false],
    ['Pennsylvania', -77, 41, true],
    ['Chukotka, west of the date line', 178, 67.5, true],
    ['Chukotka, east of the date line', -176, 67, true],
    ['Bering Sea', 180, 58, false],
    ['South Pole', 0, -89.5, true],
    ['Antarctica at the date line', 180, -85, true],
    ['Arctic Ocean', 0, 88, false],
  ];
  describe.each(['map-2x', 'map-10x'] as const)('%s', (file) => {
    const land = readCells(FILES[file].land);
    it.each(places)('has the right land or water at %s', (_, lon, lat, isLand) => {
      for (const projection of ['naturalEarth', 'equirectangular'] as const) {
        for (const shift of [0, 1.7]) {
          const v = make(12, lon + shift, lat, projection);
          expect(isFilled(trace(v, land), v.project(lon, lat))).toBe(isLand);
        }
      }
    });
  });

  it('draws only what is in view', () => {
    const cells = readCells(FILES['map-10x'].land);
    const count = (zoom: number) => trace(make(zoom, 8, 50), cells).flat().length;
    const total = cells.reduce((sum, c) => sum + decode(c.outlines as string, c.west, c.row).x.length, 0);
    expect(count(10)).toBeLessThan(total / 10);
    expect(count(40)).toBeLessThan(total / 20);
  });

  it('leaves out the parts of a line that are off screen, and nothing that shows', () => {
    const segments = (paths: [number, number][][]) =>
      paths.flatMap((path) => path.slice(1).map((to, i) => [path[i], to].flat().map((n) => n.toFixed(3)).join()));
    const xy = (segment: string) => segment.split(',').map(Number);
    for (const layer of ['states', 'rivers', 'borders']) {
      const cells = readCells(FILES['map-10x'][layer]);
      for (const zoom of [10, 40]) {
        for (const [lon, lat] of [[5, 49], [-76, 39.5], [179, 67]]) {
          const v = make(zoom, lon, lat);
          const all = segments(trace(v, cells, Infinity, 'area'));
          const drawn = new Set(segments(trace(v, cells, Infinity, 'line')));
          const known = new Set(all);
          expect([...drawn].filter((segment) => !known.has(segment))).toEqual([]);
          const shows = ([x0, y0, x1, y1]: number[]) =>
            Math.max(x0, x1) >= 0 && Math.min(x0, x1) <= v.width && Math.max(y0, y1) >= 0 && Math.min(y0, y1) <= v.height;
          expect(all.filter((segment) => shows(xy(segment)) && !drawn.has(segment))).toEqual([]);
          if (zoom === 40 && layer === 'states' && lon === 5) expect(drawn.size).toBeLessThan(all.length / 2);
        }
      }
    }
  });

  it('draws a cell on both sides of the map when the edge cuts through it', () => {
    const cell: Cell[] = [{ west: -180, row: 9, min: 0, dashed: false, outlines: 'AAgfAAgfAA' }];
    const v = new View();
    v.resize(1440, 900, 0, 70);
    v.centerOn(5, 0); // puts the edge at 175 W, in the middle of the cell
    expect(trace(v, cell)).toHaveLength(2);
    v.centerOn(180, 0);
    expect(trace(v, cell)).toHaveLength(1);
  });

  it('leaves out lines that are too fine for the zoom, and keeps dashed ones apart', () => {
    const line = (min: number, dashed: boolean) => ({ west: 0, row: 9, min, dashed, outlines: 'AAgfgf' });
    const v = make(5, 5, 5);
    const cells = [line(2, false), line(2, true), line(6, false)];
    expect(trace(v, cells, 5)).toHaveLength(1);
    expect(trace(v, cells, 5, 'dashed line')).toHaveLength(1);
    expect(trace(v, cells, 7)).toHaveLength(2);
  });

  it('puts points where d3-geo does', () => {
    const v = make(40, 121, 24);
    const d3 = geoNaturalEarth1().rotate([-121, 0]).scale(v.scale).translate([v.cx, v.cy]);
    // One line from 120 E, 20 N to 125.12 E, 25.12 N.
    const [path] = trace(v, [{ west: 120, row: 11, min: 0, dashed: false, outlines: 'AAggBggB' }]);
    const [a, b] = [d3([120, 20])!, d3([125.12, 25.12])!];
    expect(path[0][0]).toBeCloseTo(a[0], 6);
    expect(path[0][1]).toBeCloseTo(a[1], 6);
    expect(path[1][0]).toBeCloseTo(b[0], 6);
    expect(path[1][1]).toBeCloseTo(b[1], 6);
  });
});
