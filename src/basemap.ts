import {
  geoCircle,
  geoEquirectangular,
  geoNaturalEarth1,
  geoPath,
  type GeoPermissibleObjects,
} from 'd3-geo';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import landTopology from 'world-atlas/land-110m.json';
import { traceCells, type Cell } from './cells.ts';
import type { DetailStore, MapDetail } from './detail.ts';
import { drawGrid, type Box } from './graticule.ts';
import { NameLayer } from './names.ts';
import { subsolarPoint, wrap180 } from './orbit.ts';
import { xf, type View } from './projection.ts';
import { filesFor, lineZoom } from './zoom.ts';

const OCEAN = '#0d1319';
const LAND = '#303e4b';
const OUTLINE = '#2a3642';
const NIGHT = 'rgba(0, 0, 0, 0.36)';
/** Red, green, blue and opacity on a screen of ordinary density. */
type LineColor = readonly [r: number, g: number, b: number, opacity: number];
const RIVER: LineColor = [13, 19, 25, 0.66];
// Drawn over the night shading, so they read the same on both sides of it.
const BORDER: LineColor = [168, 180, 192, 0.55];
const STATE_BORDER: LineColor = [168, 180, 192, 0.24];

const topology = landTopology as unknown as Topology<{ land: GeometryCollection }>;
const land = feature(topology, topology.objects.land) as GeoPermissibleObjects;
const sphere: GeoPermissibleObjects = { type: 'Sphere' };

/**
 * Land, water, borders, grid lines, night and place names. Redraws only when the view changes, map
 * detail arrives, a name comes or goes, or the night edge moves visibly.
 */
export class BaseMap {
  private readonly ctx: CanvasRenderingContext2D;
  private drawnVersion = -1;
  private drawnSun = NaN;
  private drawnDetail = -1;
  private readonly canvas: HTMLCanvasElement;
  private readonly view: View;
  private readonly detail: DetailStore;
  private readonly names: NameLayer;

  constructor(canvas: HTMLCanvasElement, view: View, detail: DetailStore) {
    this.canvas = canvas;
    this.view = view;
    this.detail = detail;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.names = new NameLayer(this.ctx, view, detail);
  }

  /** Whether the choice of names is unfinished, so the map must keep drawing until it is. */
  get isBusy() {
    return this.names.isBusy;
  }

  /** `over` lists the labels and panels above the map, which names must stay clear of. */
  draw(timeMs: number, dpr: number, over: readonly Box[]) {
    const { view, ctx, canvas } = this;
    const [sunLon, sunLat] = subsolarPoint(timeMs);
    const halfPixelDeg = (0.5 / view.scale) * (180 / Math.PI);
    const sunMoved = !(Math.abs(wrap180(sunLon - this.drawnSun)) < halfPixelDeg);
    const files = filesFor(view.detailZoom);
    this.detail.want(files);
    const namesChanged = this.names.update(over);
    const isSame = view.version === this.drawnVersion && this.detail.version === this.drawnDetail;
    if (isSame && !namesChanged && !sunMoved) return;
    this.drawnVersion = view.version;
    this.drawnDetail = this.detail.version;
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
    const detail = this.detail.map(files);
    if (detail) {
      // Cells on the edge of the map run past it.
      const showsEdge = Math.PI * view.scale * xf(view.projection, Math.PI / 2) < view.width / 2;
      ctx.save();
      if (showsEdge) ctx.clip();
      this.drawWaterAndLand(detail, dpr);
      ctx.restore();
    } else {
      trace(land);
      ctx.fillStyle = LAND;
      ctx.fill();
    }
    trace(geoCircle().center([sunLon + 180, -sunLat]).radius(90).precision(2)());
    ctx.fillStyle = NIGHT;
    ctx.fill();
    if (detail) this.drawBorders(detail, dpr);
    drawGrid(ctx, view);
    trace(sphere);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    this.names.draw(dpr);
  }

  private trace(cells: readonly Cell[] | undefined, kind: 'area' | 'line' | 'dashed line') {
    this.ctx.beginPath();
    if (cells) traceCells(this.ctx, this.view, cells, lineZoom(this.view.scale), kind);
  }

  /**
   * Browsers draw a line one device pixel wide about eight times faster than any wider one. On a dense
   * screen that is thin, so the line is made stronger to match.
   */
  private setLine([r, g, b, opacity]: LineColor, dpr: number) {
    const { ctx } = this;
    ctx.lineJoin = 'bevel';
    ctx.lineWidth = Math.min(1, 1 / dpr);
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(1, opacity * Math.max(1, dpr) ** 0.85)})`;
  }

  private drawWaterAndLand({ land, lakes, rivers }: MapDetail, dpr: number) {
    const { ctx } = this;
    this.trace(land, 'area');
    ctx.fillStyle = LAND;
    ctx.fill();
    this.setLine(RIVER, dpr);
    this.trace(rivers, 'line');
    ctx.stroke();
    this.trace(lakes, 'area');
    ctx.fillStyle = OCEAN;
    ctx.fill();
  }

  private drawBorders({ borders, states }: MapDetail, dpr: number) {
    const { ctx } = this;
    this.setLine(STATE_BORDER, dpr);
    this.trace(states, 'line');
    ctx.stroke();
    this.setLine(BORDER, dpr);
    this.trace(borders, 'line');
    ctx.stroke();
    ctx.setLineDash([4, 3]);
    this.trace(borders, 'dashed line');
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
