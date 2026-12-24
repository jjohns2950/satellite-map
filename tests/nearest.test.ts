import { describe, expect, it } from 'vitest';
import { CLASS_INDEX } from '../src/classes.ts';
import { nearest } from '../src/satlayer.ts';

const { starlink, leo } = CLASS_INDEX;

/** Dots along y = 0, given as [x, class]. */
const dots = (...list: [x: number, cls: number][]) =>
  [
    Float32Array.from(list, ([x]) => x),
    Float32Array.from(list, () => 0),
    Uint8Array.from(list, ([, cls]) => cls),
  ] as const;

describe('the satellite a click picks', () => {
  it('is the nearest', () => {
    expect(nearest(...dots([9, leo], [1, leo], [-5, leo]), 0, 0, 20)).toBe(1);
  });

  it('is none when all are beyond reach', () => {
    expect(nearest(...dots([21, leo], [20, leo]), 0, 0, 20)).toBe(1);
    expect(nearest(...dots([21, leo]), 0, 0, 20)).toBe(-1);
    expect(nearest(...dots(), 0, 0, 20)).toBe(-1);
  });

  it('is never one that is not drawn', () => {
    expect(nearest(...dots([NaN, leo], [3, leo]), 0, 0, 20)).toBe(1);
    expect(nearest(...dots([NaN, leo]), 0, 0, 20)).toBe(-1);
  });

  it('is a brighter dot rather than a Starlink up to 2 px nearer', () => {
    expect(nearest(...dots([3, starlink], [4.5, leo]), 0, 0, 20)).toBe(1);
    expect(nearest(...dots([3, starlink], [5.5, leo]), 0, 0, 20)).toBe(0);
  });

  it('is a Starlink at the edge of reach if nothing else is there', () => {
    expect(nearest(...dots([20, starlink]), 0, 0, 20)).toBe(0);
  });

  it('is a highlighted Starlink if that is nearest, because it is drawn on top', () => {
    expect(nearest(...dots([3, starlink], [4.5, leo], [3.5, starlink]), 0, 0, 20, [0])).toBe(0);
  });
});
