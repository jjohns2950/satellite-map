import { expect, it } from 'vitest';
import { SimClock } from '../src/clock.ts';

it('runs at the chosen speed without jumping, and returns to now', () => {
  let real = 1_000_000;
  const clock = new SimClock(() => real);
  expect(clock.isLive).toBe(true);
  real += 5000;
  expect(clock.now()).toBe(real);
  clock.setSpeed(60);
  expect(clock.now()).toBe(real);
  real += 1000;
  expect(clock.now()).toBe(real - 1000 + 60_000);
  clock.setSpeed(1);
  expect(clock.isLive).toBe(false);
  clock.goLive();
  expect(clock.now()).toBe(real);
  expect(clock.isLive).toBe(true);
});
