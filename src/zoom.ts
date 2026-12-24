import { REFERENCE_SCALE } from './projection.ts';

/** Map detail files, named for the zoom that first needs them. */
export type DetailFile = 'map-2x' | 'map-10x' | 'names-2x' | 'names-5x' | 'names-10x' | 'names-20x';

const FILES: readonly { file: DetailFile; from: number }[] = [
  { file: 'map-2x', from: 2 },
  { file: 'names-2x', from: 2 },
  { file: 'names-5x', from: 5 },
  { file: 'map-10x', from: 10 },
  { file: 'names-10x', from: 10 },
  { file: 'names-20x', from: 20 },
];

/** The files needed to draw the map at a zoom, coarsest first. */
export const filesFor = (zoom: number) => FILES.filter((f) => zoom >= f.from).map((f) => f.file);

/**
 * Natural Earth rates each feature by the web-map zoom at which it first fits. Zoom 0 there is a world
 * 256 px wide, and each step doubles it.
 */
const webZoom = (scale: number) => Math.log2((scale * 2 * Math.PI) / 256);

/** The highest min_zoom of rivers, lakes and borders to draw. Depends on pixels, so a phone shows fewer. */
export const lineZoom = (scale: number) => webZoom(scale) + 0.5;

/**
 * Zooms at which the choice of names changes. Between two of them the same names stay up and only
 * move apart, so a pinch does not make them blink.
 */
const NAME_STEPS = [2, 2.4, 2.9, 3.5, 4.2, 5, 6, 7, 8.4, 10, 12, 14, 17, 20, 24, 28, 33, 40];

/** The step a zoom falls in, or null where the map has no names. */
export const nameStep = (zoom: number) => NAME_STEPS.findLast((step) => zoom >= step) ?? null;

/** The highest min_zoom of cities to name from each zoom on. National capitals are always included. */
const CITY_STEPS = [
  [5, 4],
  [10, 5.6],
  [14, 6.1],
  [20, 6.7],
  [24, 7],
  [28, 8],
  [33, 10],
] as const;

export type NameKind = 'ocean' | 'sea' | 'country' | 'capital' | 'city';

/**
 * Tells whether a place may be named at a zoom, given its Natural Earth zoom limits. The rules use the
 * zoom itself, not pixels, so a phone can reach every town; the space on screen decides how many fit.
 */
export function nameRule(zoom: number) {
  const web = webZoom(REFERENCE_SCALE * zoom);
  const cityLimit = CITY_STEPS.findLast(([from]) => zoom >= from)?.[1] ?? -Infinity;
  return ({ kind, min, max }: { kind: NameKind; min: number; max: number }) => {
    if (kind === 'city') return min <= cityLimit;
    if (kind === 'capital') return cityLimit > 0;
    return zoom >= 2 && min <= web + 1 && max >= web;
  };
}
