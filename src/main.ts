import type { SatRec } from 'satellite.js';
import { BaseMap } from './basemap.ts';
import { CLASSES } from './classes.ts';
import { SimClock } from './clock.ts';
import { DetailStore } from './detail.ts';
import { PositionFeed, search, type SearchHit } from './feed.ts';
import { ageText, dataAge, lat, launchText, lon } from './format.ts';
import type { Box } from './graticule.ts';
import { classOf, epochMs, launchYear, periodMinutes, siblingsOf, type Omm } from './omm.ts';
import { groundTrack, stateAt, toSatrec } from './orbit.ts';
import { Press } from './press.ts';
import { View, type ProjectionName } from './projection.ts';
import type { Catalog, FromWorker, ToWorker } from './protocol.ts';
import { SatLayer, type Selection } from './satlayer.ts';

const META_INTERVAL_MS = 30 * 60_000;
const TRACK_SAMPLES = 360;
const DATA_URL = `${import.meta.env.BASE_URL}data/`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const int = new Intl.NumberFormat('en-US');

const view = new View();
const clock = new SimClock();
const satsCanvas = $<HTMLCanvasElement>('sats');
const detail = new DetailStore();
const baseMap = new BaseMap($<HTMLCanvasElement>('base'), view, detail);
const layer = new SatLayer(satsCanvas, view);
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
const feed = new PositionFeed(send);

let catalog: Catalog | null = null;
let selected: (Selection & { omm: Omm; rec: SatRec; trackTime: number }) | null = null;
let wantedId: number | null = null;

// ---------------------------------------------------------------- orbital data

interface Meta {
  fetchedAt: string;
  rowCount: number;
}
let meta: Meta | null = null;
const pendingMeta = new Map<string, Meta>();
let lastMetaCheck = 0;

async function checkForData() {
  lastMetaCheck = Date.now();
  try {
    const response = await fetch(`${DATA_URL}meta.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const next = (await response.json()) as Meta;
    if (meta && !(Date.parse(next.fetchedAt) > Date.parse(meta.fetchedAt))) return;
    pendingMeta.set(next.fetchedAt, next);
    send({ type: 'load', key: next.fetchedAt, url: `${DATA_URL}active.csv?v=${encodeURIComponent(next.fetchedAt)}` });
  } catch (error) {
    loadFailed(error instanceof Error ? error.message : String(error));
  }
}

/** A failed first load needs a message; a failed refresh does not, because the old data still works. */
function loadFailed(message: string) {
  if (catalog) return;
  const retry = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Try again' });
  retry.onclick = () => {
    $('status').textContent = 'Loading orbital data…';
    void checkForData();
  };
  $('status').replaceChildren(`Could not load orbital data (${message}).`, retry);
}

function loaded(key: string, next: Catalog) {
  meta = pendingMeta.get(key) ?? meta;
  pendingMeta.clear();
  catalog = next;
  layer.setCatalog(next);
  feed.clear();
  feed.restart(clock.now(), clock.speed);
  $('status').hidden = true;
  setNearby(nearby.filter((id) => next.ids.includes(id)));
  if (selected) {
    if (next.ids.includes(selected.id)) send({ type: 'detail', id: selected.id });
    else deselect();
  }
  updateLaunch(); // every index may have changed
  updateAge();
}

worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
  switch (data.type) {
    case 'loaded':
      loaded(data.key, data.catalog);
      break;
    case 'load-error':
      loadFailed(data.message);
      break;
    case 'frame':
      feed.receive(data);
      break;
    case 'detail':
      if (data.omm) showDetail(data.omm);
      break;
  }
};
worker.onerror = () => loadFailed('the position worker stopped');

function updateAge() {
  if (!meta) return;
  const { text, stale } = dataAge(Date.now() - Date.parse(meta.fetchedAt));
  $('age').textContent = text;
  $('age').classList.toggle('warn', stale);
}

setInterval(() => {
  updateAge();
  if (Date.now() - lastMetaCheck >= META_INTERVAL_MS) void checkForData();
}, 30_000);

// ---------------------------------------------------------------- legend

const countEls = CLASSES.map((cls, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-pressed', 'true');
  button.style.setProperty('--c', cls.color);
  const label = Object.assign(document.createElement('span'), { textContent: cls.label });
  const count = Object.assign(document.createElement('span'), { className: 'num', textContent: '' });
  button.append(document.createElement('i'), label, count);
  button.onclick = () => {
    const show = layer.hidden.delete(index);
    if (!show) layer.hidden.add(index);
    button.setAttribute('aria-pressed', String(show));
    dirty = true;
  };
  return { button, count };
});
// Listed from most to least notable, the reverse of the draw order.
$('classes').append(
  ...[...countEls].reverse().map(({ button }) => {
    const li = document.createElement('li');
    li.append(button);
    return li;
  }),
);

function updateCounts(counts: number[], dropped: number) {
  countEls.forEach(({ count }, i) => setText(count, int.format(counts[i])));
  const shown = counts.reduce((sum, n, i) => sum + (layer.hidden.has(i) ? 0 : n), 0);
  setText($('total'), `${int.format(shown)} shown`);
  $('dropped').hidden = dropped === 0;
  setText($('dropped'), `${int.format(dropped)} not shown: no valid position`);
}

const setText = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

// ---------------------------------------------------------------- selection

function select(id: number) {
  wantedId = id;
  send({ type: 'detail', id });
}

function deselect() {
  const hadFocus = $('panel').contains(document.activeElement);
  selected = null;
  wantedId = null;
  updateLaunch();
  setNearby([]);
  $('panel').hidden = true;
  dirty = true;
  if (hadFocus) satsCanvas.focus();
}

const rows = Object.fromEntries(
  (
    [
      ['id', 'NORAD ID'],
      ['class', 'Class'],
      ['alt', 'Altitude'],
      ['speed', 'Speed'],
      ['lat', 'Latitude'],
      ['lon', 'Longitude'],
      ['incl', 'Inclination'],
      ['period', 'Period'],
      ['launch', 'Launch year'],
      ['age', 'Data age'],
    ] as const
  ).map(([key, label]) => {
    const dd = document.createElement('dd');
    const div = document.createElement('div');
    div.append(Object.assign(document.createElement('dt'), { textContent: label }), dd);
    $('p-list').append(div);
    return [key, dd];
  }),
) as Record<string, HTMLElement>;

function showDetail(omm: Omm) {
  const id = omm.NORAD_CAT_ID;
  if (id !== wantedId && id !== selected?.id) return;
  const isNew = selected?.id !== id;
  const classIndex = CLASSES.findIndex((c) => c.id === classOf(omm));
  selected = {
    id,
    omm,
    rec: toSatrec(omm),
    name: omm.OBJECT_NAME,
    classIndex,
    position: null,
    back: [],
    ahead: [],
    trackTime: NaN,
  };
  $('p-name').textContent = omm.OBJECT_NAME;
  markNearby();
  updateLaunch();
  rows.id.textContent = String(id);
  rows.class.textContent = CLASSES[classIndex].label;
  rows.incl.textContent = `${omm.INCLINATION.toFixed(2)}°`;
  const period = periodMinutes(omm);
  rows.period.textContent = period < 180 ? `${period.toFixed(1)} min` : `${(period / 60).toFixed(2)} h`;
  rows.launch.textContent = String(launchYear(omm) ?? 'unknown');
  $('panel').hidden = false;
  layout(); // the panel may now cover part of the map
  updateSelected(true);
  if (isNew && selected.position) {
    if (centerNext) view.centerOn(...selected.position);
    else view.reveal(...selected.position);
  }
  if (isNew && centerNext) $('p-name').focus();
  centerNext = false;
}

/** Whether to highlight launch siblings. Carries over from one selection to the next. */
let showSiblings = true;

/** Finds the selected satellite's launch siblings, for the details and the map. */
function updateLaunch() {
  const index = selected && catalog ? catalog.ids.indexOf(selected.id) : -1;
  const siblings = catalog ? siblingsOf(catalog.launches, index) : [];
  const text = launchText(catalog?.launches[index] ?? null, siblings.length);
  $('launch').hidden = siblings.length === 0;
  $('launch').textContent = text;
  $('launch').setAttribute('aria-pressed', String(showSiblings));
  $('launch-alone').hidden = siblings.length > 0;
  $('launch-alone').textContent = text;
  layer.highlight = showSiblings && siblings.length > 0 ? { selected: index, siblings } : null;
  dirty = true;
}

$('launch').onclick = () => {
  showSiblings = !showSiblings;
  updateLaunch();
};

/** Set when a satellite is picked from search, where it may be off screen. */
let centerNext = false;
let lastPanelUpdate = 0;

function updateSelected(force = false) {
  if (!selected) return;
  const now = clock.now();
  const state = stateAt(selected.rec, now);
  selected.position = state ? [state.lon, state.lat] : null;

  const orbit = periodMinutes(selected.omm) * 60_000;
  if (!(Math.abs(now - selected.trackTime) < orbit / TRACK_SAMPLES)) {
    selected.trackTime = now;
    selected.back = groundTrack(selected.rec, now, now - orbit, TRACK_SAMPLES);
    selected.ahead = groundTrack(selected.rec, now, now + orbit, TRACK_SAMPLES);
  }

  const real = performance.now();
  if (!force && real - lastPanelUpdate < 200) return;
  lastPanelUpdate = real;
  setText(rows.alt, state ? `${int.format(Math.round(state.altKm))} km` : 'unknown');
  setText(rows.speed, state ? `${state.speedKmS.toFixed(2)} km/s` : 'unknown');
  setText(rows.lat, state ? lat(state.lat) : 'unknown');
  setText(rows.lon, state ? lon(state.lon) : 'unknown');
  setText(rows.age, ageText(now - epochMs(selected.omm)));
}

$('p-close').onclick = deselect;

/** NORAD IDs the last click could have meant, nearest first, including the one it picked. */
let nearby: number[] = [];
/** The satellite whose row in the list has the mouse or the focus. */
let nearbyTarget: number | null = null;

/** Lists what else was in reach of a click. The order holds while rows are tried, so none moves away. */
function setNearby(ids: number[]) {
  nearby = ids;
  nearbyTarget = null;
  const others = ids.length - 1;
  $('nearby').hidden = others < 1;
  $('nearby-title').textContent = `${others} ${others === 1 ? 'other' : 'others'} nearby`;
  $('nearby-list').replaceChildren(
    ...ids.map((id) => {
      const index = catalog!.ids.indexOf(id);
      const button = Object.assign(document.createElement('button'), { type: 'button' });
      button.style.setProperty('--c', CLASSES[catalog!.classes[index]].color);
      button.append(
        document.createElement('i'),
        Object.assign(document.createElement('span'), { textContent: catalog!.names[index] }),
        Object.assign(document.createElement('span'), { className: 'num', textContent: String(id) }),
      );
      const point = (on: boolean) => () => {
        nearbyTarget = on ? id : null;
        dirty = true;
      };
      button.onclick = () => select(id);
      button.onmouseenter = button.onfocus = point(true);
      button.onmouseleave = button.onblur = point(false);
      const li = document.createElement('li');
      li.append(button);
      return li;
    }),
  );
  $('nearby-list').scrollTop = $('panel').scrollTop = 0;
}

function markNearby() {
  [...$('nearby-list').querySelectorAll('button')].forEach((button, i) => {
    if (nearby[i] === selected?.id) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
}

// ---------------------------------------------------------------- search

const q = $<HTMLInputElement>('q');
const results = $('results');
let hits: SearchHit[] = [];
let activeHit = -1;

function renderResults() {
  const open = q.value.trim() !== '' && catalog !== null;
  results.hidden = !open;
  q.setAttribute('aria-expanded', String(open));
  if (!open) q.removeAttribute('aria-activedescendant');
  if (!open) return;
  if (hits.length === 0) {
    results.replaceChildren(Object.assign(document.createElement('li'), { className: 'none', textContent: 'No match' }));
    return;
  }
  results.replaceChildren(
    ...hits.map((hit, i) => {
      const li = document.createElement('li');
      li.id = `hit-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === activeHit));
      li.append(
        Object.assign(document.createElement('span'), { textContent: hit.name }),
        Object.assign(document.createElement('span'), { className: 'num', textContent: String(hit.id) }),
      );
      li.onpointerdown = (e) => e.preventDefault(); // keep focus in the box until the click lands
      li.onclick = () => choose(hit);
      return li;
    }),
  );
  if (activeHit >= 0) {
    q.setAttribute('aria-activedescendant', `hit-${activeHit}`);
    results.children[activeHit].scrollIntoView({ block: 'nearest' });
  }
}

function closeResults() {
  hits = [];
  activeHit = -1;
  results.hidden = true;
  q.setAttribute('aria-expanded', 'false');
  q.removeAttribute('aria-activedescendant');
}

function choose(hit: SearchHit) {
  q.value = '';
  closeResults();
  setNearby([]);
  centerNext = true;
  if (selected?.id === hit.id && selected.position) {
    view.centerOn(...selected.position);
    centerNext = false;
  } else {
    select(hit.id);
  }
}

function runSearch() {
  hits = catalog ? search(catalog, q.value) : [];
  activeHit = hits.length > 0 ? 0 : -1;
  renderResults();
}

q.oninput = runSearch;
q.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (hits.length === 0) return;
    e.preventDefault();
    activeHit = (activeHit + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
    renderResults();
  } else if (e.key === 'Enter' && hits[activeHit]) {
    e.preventDefault();
    choose(hits[activeHit]);
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    q.value = '';
    closeResults();
  }
};
q.onblur = closeResults;
q.onfocus = runSearch;

// ---------------------------------------------------------------- time and view controls

const speedButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-speed]')];
for (const button of speedButtons) {
  button.onclick = () => {
    clock.setSpeed(Number(button.dataset.speed));
    feed.restart(clock.now(), clock.speed);
    updateClock();
  };
}
$('live').onclick = () => {
  clock.goLive();
  feed.restart(clock.now(), clock.speed);
  if (selected) selected.trackTime = NaN;
  updateClock();
};

const localFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
});

function updateClock() {
  const now = new Date(clock.now());
  setText($('utc'), `${now.toISOString().slice(0, 19).replace('T', ' ')} UTC`);
  setText($('local'), localFormat.format(now));
  for (const b of speedButtons) b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === clock.speed));
  $('live').setAttribute('aria-pressed', String(clock.isLive));
}

const projectionButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-projection]')];
const showProjection = () => {
  for (const b of projectionButtons) b.setAttribute('aria-pressed', String(b.dataset.projection === view.projection));
};
for (const button of projectionButtons) {
  button.onclick = () => {
    view.setProjection(button.dataset.projection as ProjectionName);
    showProjection();
  };
}
showProjection();

/** Where the selected satellite is on screen, or null if there is none or it is out of view. */
function selectedPoint(): [x: number, y: number] | null {
  if (!selected?.position) return null;
  const point = view.project(...selected.position);
  return view.isClear(...point) ? point : null;
}

/** Zooms around the selected satellite so it stays put, or around the middle of the map. */
const zoomStep = (factor: number) => view.zoomBy(factor, ...(selectedPoint() ?? []));

$('zoom-in').onclick = () => zoomStep(1.5);
$('zoom-out').onclick = () => zoomStep(1 / 1.5);
$('reset').onclick = () => view.reset();

satsCanvas.onkeydown = (e) => {
  const step = 60;
  const actions: Record<string, () => void> = {
    ArrowLeft: () => view.pan(step, 0),
    ArrowRight: () => view.pan(-step, 0),
    ArrowUp: () => view.pan(0, step),
    ArrowDown: () => view.pan(0, -step),
    '+': () => zoomStep(1.3),
    '=': () => zoomStep(1.3),
    '-': () => zoomStep(1 / 1.3),
    '0': () => view.reset(),
  };
  if (e.ctrlKey || e.metaKey || e.altKey || !actions[e.key]) return;
  e.preventDefault();
  actions[e.key]();
};
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selected) deselect();
});

// ---------------------------------------------------------------- pointer: hover, click, drag, pinch

const pointers = new Map<number, { x: number; y: number }>();
const press = new Press();
/** NORAD IDs in reach when the press began: by the time it ends, the dots may have moved on. */
let pressed: number[] = [];
const MOUSE_REACH = 8;
const TOUCH_REACH = 20;
let hover: { x: number; y: number } | null = null;
const tip = $('tip');

const pinch = () => {
  const [a, b] = [...pointers.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
};

satsCanvas.onpointerdown = (e) => {
  if (e.button !== 0) return;
  satsCanvas.setPointerCapture(e.pointerId);
  if (pointers.size === 0) {
    press.start(e.clientX, e.clientY, e.pointerType);
    const reach = e.pointerType === 'mouse' ? MOUSE_REACH : TOUCH_REACH;
    pressed = layer.near(e.clientX, e.clientY, reach).map((index) => catalog!.ids[index]);
  } else {
    press.dragging = true; // a pinch is never a click
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
};

satsCanvas.onpointermove = (e) => {
  hover = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null;
  const p = pointers.get(e.pointerId);
  if (!p) return;
  if (pointers.size === 1) {
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    press.move(e.clientX, e.clientY);
    if (press.dragging) {
      satsCanvas.classList.add('dragging');
      view.pan(dx, dy, p.x, p.y);
    }
    Object.assign(p, { x: e.clientX, y: e.clientY });
  } else if (pointers.size === 2) {
    const before = pinch();
    Object.assign(p, { x: e.clientX, y: e.clientY });
    const after = pinch();
    view.pan(after.x - before.x, after.y - before.y, before.x, before.y);
    // With a satellite selected and in view, pinch around it rather than around the fingers.
    if (before.d > 0) view.zoomBy(after.d / before.d, ...(selectedPoint() ?? ([after.x, after.y] as const)));
  }
};

satsCanvas.onpointerup = (e) => {
  if (!pointers.delete(e.pointerId) || pointers.size > 0) return;
  satsCanvas.classList.remove('dragging');
  if (press.dragging) return;
  if (pressed.length > 0) {
    setNearby(pressed);
    select(pressed[0]);
  } else {
    deselect();
  }
};
satsCanvas.onpointercancel = (e) => {
  pointers.delete(e.pointerId);
  satsCanvas.classList.remove('dragging');
};
satsCanvas.onpointerleave = () => {
  hover = null;
  dirty = true;
};
satsCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    // Browsers report a trackpad pinch as a wheel event with ctrlKey and small deltas.
    const rate = e.ctrlKey ? 0.01 : 0.0018;
    view.zoomBy(Math.exp(-Math.max(-300, Math.min(300, e.deltaY * lines)) * rate), e.clientX, e.clientY);
  },
  { passive: false },
);

/** Names the satellite under the mouse, and rings it or the one whose row in the nearby list is pointed at. */
function updateTip() {
  const index = hover && pointers.size === 0 ? (layer.near(hover.x, hover.y, MOUSE_REACH)[0] ?? -1) : -1;
  const target = index < 0 && nearbyTarget !== null && catalog ? catalog.ids.indexOf(nearbyTarget) : index;
  if (target !== layer.target) dirty = true;
  layer.target = target;
  satsCanvas.classList.toggle('over', index >= 0);
  tip.hidden = index < 0;
  if (index < 0 || !hover || !catalog) return;
  setText(tip, catalog.names[index]);
  const x = Math.min(hover.x + 12, view.width - tip.offsetWidth - 4);
  const y = hover.y + 14 + tip.offsetHeight > view.height ? hover.y - 8 - tip.offsetHeight : hover.y + 14;
  tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

// ---------------------------------------------------------------- layout and drawing

/** Set when something other than time or the view changes what should be on screen. */
let dirty = true;
let pixelRatio = 1;
let isFirstLayout = true;

/** Opening, closing or moving a panel moves the degree labels beside it. */
const panelEls = [$('side'), $('panel')];
let bar: Box;
function measurePanels() {
  layer.panels = panelEls.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
  bar = $('bar').getBoundingClientRect();
  dirty = true;
}

function layout() {
  pixelRatio = window.devicePixelRatio || 1;
  const narrow = innerWidth <= 720;
  const barHeight = $('bar').offsetHeight;
  document.documentElement.style.setProperty('--bar-height', `${barHeight}px`);
  if (narrow && isFirstLayout) $<HTMLDetailsElement>('legend').open = false;
  const top = narrow ? 128 : 0;
  if (view.width !== innerWidth || view.height !== innerHeight || view.top !== top || view.bottom !== barHeight) {
    view.resize(innerWidth, innerHeight, top, barHeight);
  }
  const details = $('panel').offsetHeight;
  view.setCover(narrow && details > 0 ? details + 8 : 0);
  if (isFirstLayout) view.reset();
  isFirstLayout = false;
  measurePanels();
}
addEventListener('resize', layout);
new ResizeObserver(layout).observe($('bar'));

const panelObserver = new ResizeObserver(layout);
for (const el of panelEls) panelObserver.observe(el);
layout();

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lastStep = -1;
let lastVersion = -1;
let lastDetail = -1;

function render() {
  requestAnimationFrame(render);
  // With reduced motion, satellites step once a second instead of gliding.
  const step = Math.floor(Date.now() / 1000);
  const isStill = step === lastStep && view.version === lastVersion && detail.version === lastDetail;
  if (reducedMotion.matches && isStill && !dirty && !hover && !baseMap.isBusy) return;
  if (!reducedMotion.matches || step !== lastStep || !heldTime) heldTime = clock.now();
  lastStep = step;
  const frame = feed.at(heldTime);
  // Keep drawing until there is something to show.
  dirty = frame === null;
  updateSelected();
  layer.draw(frame, selected, Math.min(pixelRatio, 2));
  baseMap.draw(heldTime, pixelRatio, [...layer.labels, ...layer.panels, bar]);
  lastVersion = view.version;
  lastDetail = detail.version;
  if (frame) updateCounts(frame.a.counts, frame.a.dropped);
  updateTip();
  updateClock();
}
let heldTime = 0;
requestAnimationFrame(render);
void checkForData();
