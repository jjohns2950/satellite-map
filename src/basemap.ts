import {
  geoCircle,
  geoEquirectangular,
  geoGraticule10,
  geoNaturalEarth1,
  geoPath,
  type GeoPermissibleObjects,
} from 'd3-geo';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import landTopology from 'world-atlas/land-110m.json';
import { subsolarPoint, wrap180 } from './orbit.ts';
import type { View } from './projection.ts';

const OCEAN = '#0d1319';
const LAND = '#303e4b';
const GRATICULE = '#19222b';
const OUTLINE = '#2a3642';
const NIGHT = 'rgba(0, 0, 0, 0.36)';

const topology = landTopology as unknown as Topology<{ land: GeometryCollection }>;
const land = feature(topology, topology.objects.land) as GeoPermissibleObjects;
const graticule = geoGraticule10();
const sphere: GeoPermissibleObjects = { type: 'Sphere' };

/** Land, graticule and night. Redraws only when the view changes or the night edge moves visibly. */
export class BaseMap {
  private readonly ctx: CanvasRenderingContext2D;
  private drawnVersion = -1;
  private drawnSun = NaN;
  private readonly canvas: HTMLCanvasElement;
  private readonly view: View;

  constructor(canvas: HTMLCanvasElement, view: View) {
    this.canvas = canvas;
    this.view = view;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  draw(timeMs: number, dpr: number) {
    const { view, ctx, canvas } = this;
    const [sunLon, sunLat] = subsolarPoint(timeMs);
    const halfPixelDeg = (0.5 / view.scale) * (180 / Math.PI);
    const sunMoved = !(Math.abs(wrap180(sunLon - this.drawnSun)) < halfPixelDeg);
    if (view.version === this.drawnVersion && !sunMoved) return;
    this.drawnVersion = view.version;
    this.drawnSun = sunLon;

    const w = Math.round(view.width * dpr);
    const h = Math.round(view.height * dpr);
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });

    const projection = (view.projection === 'naturalEarth' ? geoNaturalEarth1() : geoEquirectangular())
      .rotate([(-view.centerLon * 180) / Math.PI, 0])
      .scale(view.scale)
      .translate([view.cx, view.cy])
      .clipExtent([
        [-4, -4],
        [view.width + 4, view.height + 4],
      ]);
    const path = geoPath(projection, ctx);
    const trace = (object: GeoPermissibleObjects) => {
      ctx.beginPath();
      path(object);
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#080c10';
    ctx.fillRect(0, 0, view.width, view.height);
    trace(sphere);
    ctx.fillStyle = OCEAN;
    ctx.fill();
    trace(graticule);
    ctx.strokeStyle = GRATICULE;
    ctx.lineWidth = 1;
    ctx.stroke();
    trace(land);
    ctx.fillStyle = LAND;
    ctx.fill();
    trace(geoCircle().center([sunLon + 180, -sunLat]).radius(90).precision(2)());
    ctx.fillStyle = NIGHT;
    ctx.fill();
    trace(sphere);
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
}
