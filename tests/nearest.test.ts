import { describe, expect, it } from 'vitest';
import { CLASSES, CLASS_INDEX } from '../src/classes.ts';
import { classOf } from '../src/omm.ts';
import { propagateAll, toSatrec } from '../src/orbit.ts';
import { geodeticLat, View } from '../src/projection.ts';
import { nearest } from '../src/satlayer.ts';
import { seed, seedTime } from './helpers.ts';

const { starlink, leo } = CLASS_INDEX;

/** Dots along y = 0, given as [x, class]. */
const dots = (...list: [x: number, cls: number][]) =>
  [
    Float32Array.from(list, ([x]) => x),
    Float32Array.from(list, () => 0),
    Uint8Array.from(list, ([, cls]) => cls),
  ] as const;

describe('satellites near a click', () => {
  it('lists them nearest first', () => {
    expect(nearest(...dots([9, leo], [1, leo], [-5, leo]), 0, 0, 20)).toEqual([1, 2, 0]);
  });

  it('leaves out anything beyond reach', () => {
    expect(nearest(...dots([20, leo], [21, leo]), 0, 0, 20)).toEqual([0]);
    expect(nearest(...dots([21, leo]), 0, 0, 20)).toEqual([]);
  });

  it('leaves out satellites that are not drawn', () => {
    expect(nearest(...dots([NaN, leo], [3, leo]), 0, 0, 20)).toEqual([1]);
  });

  it('puts a Starlink behind a brighter dot up to 2 px farther away', () => {
    expect(nearest(...dots([3, starlink], [4.5, leo]), 0, 0, 20)).toEqual([1, 0]);
    expect(nearest(...dots([3, starlink], [5.5, leo]), 0, 0, 20)).toEqual([0, 1]);
  });

  it('puts a highlighted Starlink first, because it is drawn on top', () => {
    expect(nearest(...dots([3, starlink], [4.5, leo], [3.5, starlink]), 0, 0, 20, [0])).toEqual([0, 1, 2]);
  });

  it('stops at the pick and 20 others', () => {
    const crowd = dots(...Array.from({ length: 60 }, (_, i): [number, number] => [i / 4, leo]));
    expect(nearest(...crowd, 0, 0, 20)).toEqual(Array.from({ length: 21 }, (_, i) => i));
  });
});

// The point of the list: at the opening view, the crowd is far too thick for the nearest dot to be right.
describe('finding the satellite someone aimed at, at the opening view', () => {
  const classes = Uint8Array.from(seed, (o) => CLASS_INDEX[classOf(o)]);
  const xyz = new Float32Array(seed.length * 3);
  propagateAll(seed.map(toSatrec), classes, seedTime, xyz, CLASSES.length);

  /** Share of evenly spread targets that are listed when the aim is off by `miss` px in a turning direction. */
  function found(width: number, height: number, top: number, bottom: number, reach: number, miss: number) {
    const view = new View();
    view.resize(width, height, top, bottom);
    view.reset();
    const sx = new Float32Array(seed.length).fill(NaN);
    const sy = new Float32Array(seed.length).fill(NaN);
    const targets: number[] = [];
    for (let i = 0; i < seed.length; i++) {
      const [x, y, z] = xyz.subarray(i * 3, i * 3 + 3);
      if (!Number.isFinite(x)) continue;
      const point = view.project((Math.atan2(y, x) * 180) / Math.PI, (geodeticLat(x, y, z) * 180) / Math.PI);
      if (!view.isClear(...point)) continue;
      [sx[i], sy[i]] = point;
      targets.push(i);
    }
    const tries = targets.filter((_, k) => k % Math.floor(targets.length / 400) === 0);
    const hits = tries.filter((i, k) =>
      nearest(sx, sy, classes, sx[i] + miss * Math.cos(k), sy[i] + miss * Math.sin(k), reach).includes(i),
    );
    return hits.length / tries.length;
  }

  it('lists it for a finger 6 px off on a 390 px phone', () => {
    expect(found(390, 844, 128, 164, 20, 6)).toBeGreaterThan(0.97);
  });

  it('lists it for a mouse 3 px off on a desktop', () => {
    expect(found(1440, 900, 0, 70, 8, 3)).toBeGreaterThan(0.99);
  });
});
