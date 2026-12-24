import { describe, expect, it } from 'vitest';
import { Press } from '../src/press.ts';

/** Presses at (100, 100), then moves through each offset in turn. Returns whether it became a drag. */
function slide(pointerType: string, ...offsets: [dx: number, dy: number][]) {
  const press = new Press();
  press.start(100, 100, pointerType);
  for (const [dx, dy] of offsets) press.move(100 + dx, 100 + dy);
  return press.dragging;
}

describe('telling a tap from a drag', () => {
  it('forgives a finger that slides up to 10 px', () => {
    expect(slide('touch')).toBe(false);
    expect(slide('touch', [5, 0])).toBe(false);
    expect(slide('touch', [6, 8])).toBe(false);
  });

  it('starts a drag once a finger is more than 10 px away', () => {
    expect(slide('touch', [11, 0])).toBe(true);
    expect(slide('touch', [8, 8])).toBe(true);
  });

  it('gives a pen the same room as a finger', () => {
    expect(slide('pen', [0, 9])).toBe(false);
  });

  it('starts a mouse drag after 4 px', () => {
    expect(slide('mouse', [4, 0])).toBe(false);
    expect(slide('mouse', [5, 0])).toBe(true);
  });

  it('measures distance from the start, so a finger trembling in place is still a tap', () => {
    expect(slide('touch', [4, 0], [-4, 0], [4, 0], [-4, 0], [0, 0])).toBe(false);
  });

  it('stays a drag when the finger comes back to where it started', () => {
    expect(slide('touch', [40, 0], [0, 0])).toBe(true);
  });

  it('starts afresh with the next press', () => {
    const press = new Press();
    press.start(0, 0, 'touch');
    press.move(50, 0);
    press.start(50, 0, 'touch');
    expect(press.dragging).toBe(false);
    press.move(55, 0);
    expect(press.dragging).toBe(false);
  });
});
