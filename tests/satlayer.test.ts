import { describe, expect, it } from 'vitest';
import { CLASSES, CLASS_INDEX } from '../src/classes.ts';
import { View } from '../src/projection.ts';
import { SatLayer, type Selection } from '../src/satlayer.ts';

const { starlink, leo, station } = CLASS_INDEX;

/** A canvas that records each dot filled and each circle outlined, in order. */
function recorder() {
  const drawn: { kind: 'fill' | 'stroke'; x: number; across: number; color: string; alpha: number; line: number }[] = [];
  let path: { x: number; across: number }[] = [];
  const texts: string[] = [];
  const nothing = () => {};
  const add = (kind: 'fill' | 'stroke', color: string, shapes = path) => {
    for (const s of shapes) {
      drawn.push({ kind, x: Math.round(s.x), across: s.across, color, alpha: ctx.globalAlpha, line: ctx.lineWidth });
    }
  };
  const ctx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    beginPath: () => void (path = []),
    arc: (x: number, _y: number, r: number) => void path.push({ x, across: 2 * r }),
    fill: () => add('fill', ctx.fillStyle),
    stroke: () => add('stroke', ctx.strokeStyle),
    fillRect: (x: number, _y: number, w: number) => add('fill', ctx.fillStyle, [{ x: x + w / 2, across: w }]),
    measureText: () => ({ width: 20 }),
    ...{ setTransform: nothing, clearRect: nothing, moveTo: nothing, lineTo: nothing, setLineDash: nothing },
    strokeText: nothing,
    fillText: (text: string) => void texts.push(text),
  };
  return { canvas: { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement, drawn, texts };
}

/** Satellites on the equator, 40 degrees apart, the first one selected unless others are named. */
function scene(classes: number[], ids = classes.map((_, i) => i + 1)) {
  const view = new View();
  view.resize(1000, 600, 0, 0);
  view.reset();
  const { canvas, drawn, texts } = recorder();
  const layer = new SatLayer(canvas, view);
  const lons = classes.map((_, i) => i * 40 - 60);
  layer.setCatalog({
    names: classes.map((_, i) => `SAT ${i}`),
    ids: Int32Array.from(ids),
    classes: Uint8Array.from(classes),
    launches: classes.map(() => null),
    parts: [],
  });
  const rad = (d: number) => (d * Math.PI) / 180;
  const positions = Float32Array.from(lons.flatMap((d) => [7000 * Math.cos(rad(d)), 7000 * Math.sin(rad(d)), 0]));
  const frame = { time: 0, positions, counts: [], dropped: 0 };
  const selection = (i: number): Selection => ({
    id: ids[i],
    name: `SAT ${i}`,
    classIndex: classes[i],
    position: [lons[i], 0],
    back: [],
    ahead: [],
  });
  const draw = (...selected: number[]) => {
    drawn.length = texts.length = 0;
    layer.draw({ a: frame, b: frame, f: 0 }, (selected.length > 0 ? selected : [0]).map(selection), 1);
    /** What was drawn at satellite i, in order. */
    return (i: number) => drawn.filter((d) => d.x === Math.round(view.project(lons[i], 0)[0]));
  };
  return { layer, draw, drawn, texts };
}

describe('drawing launch siblings', () => {
  it('draws everything as usual with no highlight', () => {
    const at = scene([leo, starlink, leo, station]).draw();
    expect(at(1)).toMatchObject([{ kind: 'fill', alpha: CLASSES[starlink].alpha }]);
    expect(at(2)).toMatchObject([{ kind: 'fill', alpha: CLASSES[leo].alpha }]);
  });

  it('dims the others to a quarter and redraws siblings large, opaque and outlined, above them all', () => {
    const { layer, draw, drawn } = scene([leo, starlink, leo, station]);
    layer.highlight = { selected: 0, siblings: [1] };
    const at = draw();
    expect(at(2)).toMatchObject([{ kind: 'fill', alpha: CLASSES[leo].alpha * 0.25 }]);
    expect(at(3)).toMatchObject([{ kind: 'fill', alpha: CLASSES[station].alpha * 0.25 }]);
    const [, dot, outline] = at(1);
    expect(dot).toMatchObject({ kind: 'fill', color: CLASSES[starlink].color, alpha: 1 });
    expect(dot.across).toBeGreaterThanOrEqual(5);
    expect(outline).toMatchObject({ kind: 'stroke', color: '#dfe6ec', alpha: 1, line: 1 });
    expect(outline.across - outline.line).toBe(dot.across); // the outline surrounds the dot rather than covering it
    expect(drawn.indexOf(dot)).toBeGreaterThan(drawn.indexOf(at(3)[0]));
  });

  it('keeps the selected satellite at its normal opacity', () => {
    const { layer, draw } = scene([station, starlink]);
    const usual = draw()(0);
    layer.highlight = { selected: 0, siblings: [1] };
    const [dimmed, ...rest] = draw()(0);
    expect(dimmed.alpha).toBe(0.25);
    expect(rest).toEqual(usual);
  });

  it('keeps siblings hidden when the legend hides their class', () => {
    const { layer, draw } = scene([leo, starlink, station]);
    layer.highlight = { selected: 0, siblings: [1, 2] };
    layer.hidden.add(starlink);
    const at = draw();
    expect(at(1)).toEqual([]);
    expect(at(2)).toHaveLength(3);
  });

  it('forgets the highlight when the list of satellites changes', () => {
    const { layer } = scene([leo, starlink]);
    layer.highlight = { selected: 0, siblings: [1] };
    layer.setCatalog({ names: [], ids: new Int32Array(0), classes: new Uint8Array(0), launches: [], parts: [] });
    expect(layer.highlight).toBeNull();
  });
});

describe('dimming without siblings', () => {
  it('dims every dot but the selected one, which keeps its full color', () => {
    const { layer, draw } = scene([leo, starlink, leo]);
    layer.dimsOthers = true;
    const at = draw();
    expect(at(1)).toMatchObject([{ kind: 'fill', alpha: CLASSES[starlink].alpha * 0.25 }]);
    expect(at(2)).toMatchObject([{ kind: 'fill', alpha: CLASSES[leo].alpha * 0.25 }]);
    expect(at(0).some((d) => d.kind === 'fill' && d.alpha === 1 && d.across === 6)).toBe(true);
  });
});

describe('drawing several selected satellites', () => {
  const rings = (shapes: { kind: string; across: number }[]) => shapes.filter((d) => d.kind === 'stroke' && d.across === 16);

  it('rings and labels each of them', () => {
    const { layer, draw } = scene([leo, starlink, leo, station]);
    const at = draw(0, 2);
    expect([0, 1, 2, 3].map((i) => rings(at(i)).length)).toEqual([1, 0, 1, 0]);
    const selectedLabels = layer.labels.filter((l) => l.bottom - l.top === 18);
    expect(selectedLabels).toHaveLength(2);
  });

  it('draws none when nothing is selected', () => {
    const { layer, draw } = scene([leo, starlink]);
    draw(0, 1);
    const count = layer.labels.length;
    layer.draw(null, [], 1);
    expect(count).toBeGreaterThan(layer.labels.length);
  });

  it('keeps the others bright while the siblings of one are highlighted', () => {
    const { layer, draw } = scene([leo, starlink, leo, station]);
    layer.highlight = { selected: 0, siblings: [1] };
    expect(draw(2, 0)(2).at(-1)).toMatchObject({ kind: 'stroke', across: 16, alpha: 1 });
  });
});

describe('space station labels', () => {
  const ISS = 25544;
  const TIANHE = 48274;
  const stations = () => scene([leo, station, station], [1, ISS, TIANHE]);
  const named = (texts: string[]) => texts.filter((t) => /ISS|CSS|SAT/.test(t)).sort();

  it('show for both stations when something else is selected', () => {
    const { draw, texts } = stations();
    draw(0);
    expect(named(texts)).toEqual(['CSS', 'ISS', 'SAT 0']);
  });

  it('stay the same, and are not doubled, when a station is selected', () => {
    const { draw, texts } = stations();
    draw(2);
    expect(named(texts)).toEqual(['CSS', 'ISS']);
    draw(1, 2);
    expect(named(texts)).toEqual(['CSS', 'ISS']);
  });

  it('go away when the legend hides the stations', () => {
    const { layer, draw, texts } = stations();
    layer.hidden.add(station);
    draw(0);
    expect(named(texts)).toEqual(['SAT 0']);
  });
});
