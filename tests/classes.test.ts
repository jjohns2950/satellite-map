import { describe, expect, it } from 'vitest';
import { CLASSES } from '../src/classes.ts';

const OCEAN = '#0d1319';
type Triple = readonly [number, number, number];

/** Machado, Oliveira and Fernandes (2009), severity 1, for linear RGB. */
const VISION: Record<string, readonly [Triple, Triple, Triple]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const times = (m: readonly Triple[], v: readonly number[]) => m.map((row) => row.reduce((sum, k, i) => sum + k * v[i], 0));

/** A dot's color as someone sees it: drawn on the ocean at its opacity, as the canvas does, then in OKLab. */
function seen(color: string, alpha: number, vision: readonly Triple[]) {
  const ocean = channels(OCEAN);
  const drawn = channels(color).map((c, i) => linear(alpha * c + (1 - alpha) * ocean[i]));
  const rgb = times(vision, drawn).map((c) => Math.min(1, Math.max(0, c)));
  const lms = times(
    [
      [0.4122214708, 0.5363325363, 0.0514459929],
      [0.2119034982, 0.6806995451, 0.1073969566],
      [0.0883024619, 0.2817188376, 0.6299787005],
    ],
    rgb,
  ).map(Math.cbrt);
  return times(
    [
      [0.2104542553, 0.793617785, -0.0040720468],
      [1.9779984951, -2.428592205, 0.4505937099],
      [0.0259040371, 0.7827717662, -0.808675766],
    ],
    lms,
  );
}

describe('class colors', () => {
  it.each(Object.entries(VISION))('stay at least 9 apart in %s vision, as drawn', (_name, vision) => {
    const colors = CLASSES.map((c) => ({ id: c.id, lab: seen(c.color, c.alpha, vision) }));
    const tooClose = colors.flatMap((a, i) =>
      colors.slice(i + 1).flatMap((b) => {
        const distance = 100 * Math.hypot(...a.lab.map((v, k) => v - b.lab[k]));
        return distance < 9 ? [`${a.id} and ${b.id}: ${distance.toFixed(1)}`] : [];
      }),
    );
    expect(tooClose).toEqual([]);
  });
});
