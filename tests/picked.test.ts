import { describe, expect, it } from 'vitest';
import { Picked } from '../src/picked.ts';

const sat = (id: number, version = 1) => ({ id, version });
const picked = (...ids: number[]) => {
  const p = new Picked<{ id: number; version: number }>();
  for (const id of ids) p.add(sat(id), true);
  return p;
};
const ids = (p: Picked<{ id: number; version: number }>) => p.all.map((s) => s.id);

describe('selected satellites', () => {
  it('are replaced by a plain click', () => {
    const p = picked(1, 2, 3);
    p.add(sat(4), false);
    expect(ids(p)).toEqual([4]);
  });

  it('are kept by a shift-click, and the details show the newest', () => {
    const p = picked(1);
    p.add(sat(2), true);
    expect(ids(p)).toEqual([1, 2]);
    expect(p.main?.id).toBe(2);
  });

  it('come down to one when that one is clicked again without shift', () => {
    const p = picked(1, 2, 3);
    p.add(sat(1), false);
    expect(ids(p)).toEqual([1]);
  });

  it('never include the same satellite twice', () => {
    const p = picked(1, 2);
    p.add(sat(1), true);
    expect(ids(p)).toEqual([2, 1]);
  });

  it('lose one to a second shift-click, and the details fall back to the one before', () => {
    const p = picked(1, 2, 3);
    p.remove(3);
    expect(p.main?.id).toBe(2);
    p.remove(1);
    expect(ids(p)).toEqual([2]);
    p.remove(2);
    expect(p.main).toBeNull();
  });

  it('keep their order when new data arrives for one of them', () => {
    const p = picked(1, 2, 3);
    p.update(sat(2, 9));
    expect(p.all).toEqual([sat(1), sat(2, 9), sat(3)]);
    p.update(sat(7));
    expect(ids(p)).toEqual([1, 2, 3]);
  });
});
