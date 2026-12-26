import type { SatRec } from 'satellite.js';
import { BaseMap } from './basemap.ts';
import { CLASSES } from './classes.ts';
import { SimClock } from './clock.ts';
import { DetailStore } from './detail.ts';
import { PositionFeed, search, type SearchHit } from './feed.ts';
import { ageText, dataAge, lat, launchText, lon, orbitSource, orbitWarning } from './format.ts';
import type { Box } from './graticule.ts';
import { IdentityStore, identityRows } from './identity.ts';
import {
  classOf,
  hasTemporaryNumber,
  isHobbyist,
  launchId,
  launchYear,
  observedMs,
  periodMinutes,
  siblingsOf,
  titleOf,
  type Omm,
} from './omm.ts';
import { groundTrack, stateAt, toSatrec } from './orbit.ts';
import { Picked } from './picked.ts';
import { Press } from './press.ts';
import { View, type ProjectionName } from './projection.ts';
import type { Catalog, FromWorker, ToWorker } from './protocol.ts';
import { SatLayer, type Selection } from './satlayer.ts';
import { partName } from './stations.ts';

const META_INTERVAL_MS = 30 * 60_000;
const TRACK_SAMPLES = 360;
const DATA_URL = `${import.meta.env.BASE_URL}data/`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const int = new Intl.NumberFormat('en-US');
/** The same conditions as in style.css. */
const phone = matchMedia('(max-width: 720px), (max-height: 500px) and (orientation: landscape)');
const sideways = matchMedia('(max-height: 500px) and (orientation: landscape)');

const view = new View();
const clock = new SimClock();
const satsCanvas = $<HTMLCanvasElement>('sats');
const detail = new DetailStore();
const baseMap = new BaseMap($<HTMLCanvasElement>('base'), view, detail);
const layer = new SatLayer(satsCanvas, view);
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
const feed = new PositionFeed(send);
const identities = new IdentityStore(loadIdentities, () => showIdentity());

let catalog: Catalog | null = null;
type Tracked = Selection & { omm: Omm; rec: SatRec; trackTime: number };
const picked = new Picked<Tracked>();
/** Satellites whose data is on its way, and what to do with each when it arrives. */
const wanted = new Map<number, { add: boolean; center: boolean }>();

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
    send({
      type: 'load',
      key: next.fetchedAt,
      url: `${DATA_URL}active.csv?v=${encodeURIComponent(next.fetchedAt)}`,
      hobbyistUrl: `${DATA_URL}hobbyist.json`,
    });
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
  if (picked.main) {
    for (const { id } of picked.all) {
      if (next.ids.includes(id)) send({ type: 'detail', id });
      else picked.remove(id);
    }
    if (!picked.main) deselect();
  }
  updateLaunch(); // every index may have changed
  updateAge();
}

async function loadIdentities(): Promise<unknown> {
  // Asks the server whether the file has changed, and downloads it only if so.
  const response = await fetch(`${DATA_URL}identity.json`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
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
      receiveDetail(data.id, data.omm);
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
  button.onclick = () => showClass(index, layer.hidden.has(index));
  return { button, count };
});

function showClass(index: number, show: boolean) {
  if (show) layer.hidden.delete(index);
  else layer.hidden.add(index);
  countEls[index].button.setAttribute('aria-pressed', String(show));
  $('all').textContent = layer.hidden.size > 0 ? 'Select all' : 'Select none';
  dirty = true;
}

$('all').onclick = () => {
  const show = layer.hidden.size > 0;
  CLASSES.forEach((_, index) => showClass(index, show));
};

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

/** Asks for a satellite's data, then shows it: alone, or along with the ones already selected. */
function select(id: number, { add = false, center = false } = {}) {
  if (!add) wanted.clear();
  wanted.set(id, { add, center });
  send({ type: 'detail', id });
}

/** A shift-click: adds a satellite to the selection, or takes it out again. */
function toggle(id: number) {
  if (wanted.delete(id)) return;
  if (!picked.has(id)) {
    select(id, { add: true });
    return;
  }
  picked.remove(id);
  if (picked.main) showDetails();
  else deselect();
}

function deselect() {
  const hadFocus = $('panel').contains(document.activeElement);
  picked.clear();
  wanted.clear();
  shownId = null;
  updateLaunch();
  $('panel').hidden = true;
  setOpen($('panel'), $('p-more'), false);
  layout(); // uncovers the map, so it can go back to where it was
  view.unfit();
  dirty = true;
  if (hadFocus) satsCanvas.focus();
}

/** One line of the details: a label, and the element that holds its value. */
function addRow(list: HTMLElement, label: string): HTMLElement {
  const dd = document.createElement('dd');
  const div = document.createElement('div');
  div.append(Object.assign(document.createElement('dt'), { textContent: label }), dd);
  list.append(div);
  return dd;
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
      ['year', 'Launch year'],
      ['launch', 'Launch number'],
      ['age', 'Data age'],
      ['source', 'Orbit source'],
    ] as const
  ).map(([key, label]) => [key, addRow($('p-list'), label)]),
) as Record<string, HTMLElement>;
rows.launch.className = 'whole';
rows.source.parentElement!.className = 'wide';
/** What a phone shows before "Details" is tapped, along with the purpose. */
for (const row of [rows.alt, rows.speed]) row.parentElement!.className = 'brief';
const setLabel = (row: HTMLElement, label: string) => (row.previousElementSibling!.textContent = label);

/** Takes in a satellite's data: one that was asked for, or new data for one that is selected. */
function receiveDetail(id: number, omm: Omm | null) {
  const want = wanted.get(id);
  wanted.delete(id);
  if (!omm || (!want && !picked.has(id))) return;
  const isNew = picked.main?.id !== id;
  const satellite: Tracked = {
    id,
    omm,
    rec: toSatrec(omm),
    name: titleOf(omm),
    classIndex: CLASSES.findIndex((c) => c.id === classOf(omm)),
    position: null,
    back: [],
    ahead: [],
    trackTime: NaN,
  };
  if (want) picked.add(satellite, want.add);
  else picked.update(satellite);
  showDetails();
  if (!want) return;
  if (satellite.position) {
    const { position, back, ahead } = satellite;
    // A phone's opening view is too narrow for most orbits. Someone who zoomed in to tap wants to stay there.
    const wantsOrbit = phone.matches && (want.center || (isNew && !view.isZoomedIn));
    if (wantsOrbit && !(view.shows(back) && view.shows(ahead))) showOrbit();
    else if (want.center && !phone.matches) view.centerOn(...position);
    else if (want.center || isNew) view.reveal(...position);
  }
  if (want.center) $('p-name').focus();
}

/** Moves and zooms the map to show the whole orbit of the satellite in the details. */
function showOrbit() {
  const { position, back, ahead } = picked.main ?? {};
  if (position) view.fit([...back!, ...ahead!], position);
}
$('fit').onclick = showOrbit;

/** Shows or hides the part of the details, or of the bar, that a phone leaves out at first. */
function setOpen(el: HTMLElement, button: HTMLElement, open: boolean) {
  el.classList.toggle('open', open);
  button.setAttribute('aria-expanded', String(open));
}
$('p-more').onclick = () => {
  setOpen($('panel'), $('p-more'), !$('panel').classList.contains('open'));
  $('panel').scrollTop = 0;
};
$('more').onclick = () => setOpen($('bar'), $('more'), !$('bar').classList.contains('open'));

/** NORAD ID of the satellite the details showed last, or null if they were closed. */
let shownId: number | null = null;

/** Fills in the details of the satellite selected last. */
function showDetails() {
  if (!picked.main) return;
  const { id, omm, name, classIndex } = picked.main;
  $('p-name').textContent = name;
  updateLaunch();
  setLabel(rows.id, hasTemporaryNumber(omm) ? 'Temporary ID' : 'NORAD ID');
  rows.id.textContent = String(id);
  setLabel(rows.age, isHobbyist(omm) ? 'Last observed' : 'Data age');
  rows.age.parentElement!.classList.toggle('wide', isHobbyist(omm)); // too long for half a phone's width
  const source = orbitSource(omm);
  rows.source.textContent = source;
  rows.source.parentElement!.hidden = source === null;
  const warning = orbitWarning(omm, Date.now());
  $('orbit-note').textContent = warning;
  $('orbit-note').hidden = warning === '';
  rows.class.textContent = CLASSES[classIndex].label;
  rows.incl.textContent = `${omm.INCLINATION.toFixed(2)}°`;
  const period = periodMinutes(omm);
  rows.period.textContent = period < 180 ? `${period.toFixed(1)} min` : `${(period / 60).toFixed(2)} h`;
  rows.year.textContent = String(launchYear(omm) ?? 'unknown');
  rows.launch.textContent = launchId(omm) ?? 'unknown';
  showIdentity();
  showParts(id);
  $('panel').hidden = false;
  if (id !== shownId) $('panel').scrollTop = 0;
  shownId = id;
  layout(); // the panel may now cover part of the map
  updateSelected(true);
}

/** Says who and what the satellite in the details is, once that has been downloaded. */
function showIdentity() {
  if (!picked.main || !meta) return;
  identities.want(meta.fetchedAt);
  const { id, omm } = picked.main;
  const { state } = identities;
  const identity = hasTemporaryNumber(omm) ? null : identities.find(id, omm.OBJECT_ID);
  $('identity-list').replaceChildren();
  if (state === 'ready') {
    for (const [label, value] of identityRows(identity, omm)) {
      const row = addRow($('identity-list'), label);
      row.textContent = value;
      row.parentElement!.classList.toggle('brief', label === 'Purpose');
    }
  }
  $('identity-note').textContent = {
    loading: 'Loading…',
    failed: 'Could not load the owner and purpose. Trying again soon.',
    ready: identity || hasTemporaryNumber(omm) ? '' : 'GCAT has no confirmed match for this catalog number.',
  }[state];
  $('identity-note').hidden = $('identity-note').textContent === '';
  // GCAT's date says more than the year does, and its launch number replaces an unknown one.
  rows.year.parentElement!.hidden = Boolean(identity?.launched);
  rows.launch.parentElement!.hidden = Boolean(identity?.launch) && launchId(omm) === null;
}

/** Lists what is attached to a space station, each with its own launch year. Empty for anything else. */
function showParts(id: number) {
  const parts = catalog?.parts.filter((p) => p.station === id) ?? [];
  $('attached').hidden = parts.length === 0;
  $('attached-title').textContent = `${parts.length} attached, by launch year`;
  $('attached-list').replaceChildren();
  for (const { name, year } of parts) {
    addRow($('attached-list'), partName(name)).textContent = String(year ?? 'unknown');
  }
}

/** Whether to highlight launch siblings. Carries over from one selection to the next. */
let showSiblings = true;

/** Finds the launch siblings of the satellite in the details, for the details and the map. */
function updateLaunch() {
  const selected = picked.main;
  const index = selected && catalog ? catalog.ids.indexOf(selected.id) : -1;
  const siblings = catalog ? siblingsOf(catalog.launches, index) : [];
  const text = selected ? launchText(selected.omm, siblings.length) : '';
  $('launch').hidden = siblings.length === 0;
  $('launch').textContent = text;
  $('launch').setAttribute('aria-pressed', String(showSiblings));
  $('launch-alone').hidden = siblings.length > 0;
  $('launch-alone').textContent = text;
  layer.highlight = showSiblings && siblings.length > 0 ? { selected: index, siblings } : null;
  layer.dimsOthers = phone.matches && selected !== null; // the map is small, and an orbit gets lost among the dots
  dirty = true;
}

$('launch').onclick = () => {
  showSiblings = !showSiblings;
  updateLaunch();
};

let lastPanelUpdate = 0;

/** Moves a selected satellite to a time, along with its track when that is due. */
function moveTo(satellite: Tracked, now: number) {
  const state = stateAt(satellite.rec, now);
  satellite.position = state ? [state.lon, state.lat] : null;

  const orbit = periodMinutes(satellite.omm) * 60_000;
  if (!(Math.abs(now - satellite.trackTime) < orbit / TRACK_SAMPLES)) {
    satellite.trackTime = now;
    satellite.back = groundTrack(satellite.rec, now, now - orbit, TRACK_SAMPLES);
    satellite.ahead = groundTrack(satellite.rec, now, now + orbit, TRACK_SAMPLES);
  }
  return state;
}

function updateSelected(force = false) {
  if (!picked.main) return;
  const now = clock.now();
  const state = picked.all.map((s) => moveTo(s, now)).at(-1); // the details show the last

  const real = performance.now();
  if (!force && real - lastPanelUpdate < 200) return;
  lastPanelUpdate = real;
  if (meta) identities.want(meta.fetchedAt); // tries again after a failure
  setText(rows.alt, state ? `${int.format(Math.round(state.altKm))} km` : 'unknown');
  setText(rows.speed, state ? `${state.speedKmS.toFixed(2)} km/s` : 'unknown');
  setText(rows.lat, state ? lat(state.lat) : 'unknown');
  setText(rows.lon, state ? lon(state.lon) : 'unknown');
  const { omm } = picked.main;
  const age = now - observedMs(omm);
  setText(rows.age, Number.isNaN(age) ? 'unknown' : isHobbyist(omm) && age > 0 ? `${ageText(age)} ago` : ageText(age));
}

$('p-close').onclick = deselect;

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
      li.onclick = (e) => choose(hit, e.shiftKey);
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

function choose(hit: SearchHit, add: boolean) {
  q.value = '';
  closeResults();
  select(hit.opens, { add, center: true }); // it may be off screen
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
    choose(hits[activeHit], e.shiftKey);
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
  for (const satellite of picked.all) satellite.trackTime = NaN;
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

/** Where the satellite in the details is on screen, or null if there is none or it is out of view. */
function selectedPoint(): [x: number, y: number] | null {
  if (!picked.main?.position) return null;
  const point = view.project(...picked.main.position);
  return view.isClear(...point) ? point : null;
}

/** Zooms around the selected satellite so it stays put, or around the middle of the map. */
const zoomStep = (factor: number) => view.zoomBy(factor, ...(selectedPoint() ?? []));

$('zoom-in').onclick = () => zoomStep(1.5);
$('zoom-out').onclick = () => zoomStep(1 / 1.5);
$('reset').onclick = () => view.reset();

satsCanvas.onkeydown = (e) => {
  if (e.key !== 'Shift') satsCanvas.classList.remove('clicked');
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
  if (e.key === 'Escape' && picked.main) deselect();
});

// ---------------------------------------------------------------- pointer: hover, click, drag, pinch

const pointers = new Map<number, { x: number; y: number }>();
const press = new Press();
/** NORAD ID of the satellite under the press when it began: by the time it ends, the dots may have moved on. */
let pressed: number | null = null;
/** Whether shift was down when the press began. */
let isShiftPress = false;
const MOUSE_REACH = 8;
const TOUCH_REACH = 20;
let hover: { x: number; y: number } | null = null;
const tip = $('tip');

const pinch = () => {
  const [a, b] = [...pointers.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
};

satsCanvas.onblur = () => satsCanvas.classList.remove('clicked');
satsCanvas.onpointerdown = (e) => {
  if (e.button !== 0) return;
  satsCanvas.setPointerCapture(e.pointerId);
  satsCanvas.classList.add('clicked');
  if (pointers.size === 0) {
    press.start(e.clientX, e.clientY, e.pointerType);
    const reach = e.pointerType === 'mouse' ? MOUSE_REACH : TOUCH_REACH;
    isShiftPress = e.shiftKey;
    pressed = catalog?.ids[layer.hit(e.clientX, e.clientY, reach)] ?? null;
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
  if (pressed === null) {
    if (!isShiftPress) deselect(); // a shift-click that misses keeps what is selected
  } else if (isShiftPress) {
    toggle(pressed);
  } else {
    select(pressed);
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

/** Names and rings the satellite under the mouse. */
function updateTip() {
  const index = hover && pointers.size === 0 ? layer.hit(hover.x, hover.y, MOUSE_REACH) : -1;
  if (index !== layer.target) dirty = true;
  layer.target = index;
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
  q.placeholder = phone.matches ? 'Search name or ID' : 'Search name or NORAD ID';
  if (phone.matches && isFirstLayout) $<HTMLDetailsElement>('legend').open = false;
  // Opened with "More", the bar covers the map for a moment instead of rescaling it.
  const isOverlay = phone.matches && $('bar').classList.contains('open');
  const barHeight = isOverlay ? view.bottom : $('bar').offsetHeight;
  document.documentElement.style.setProperty('--bar-height', `${barHeight}px`);
  const searchBox = $('search').getBoundingClientRect();
  const top = phone.matches && !sideways.matches ? Math.ceil(searchBox.bottom) + 4 : 0;
  if (view.width !== innerWidth || view.height !== innerHeight || view.top !== top || view.bottom !== barHeight) {
    view.resize(innerWidth, innerHeight, top, barHeight);
  }
  const details = $('panel').getBoundingClientRect(); // all zeros while closed
  const isCovered = phone.matches && details.height > 0;
  view.setCover(
    isCovered && !sideways.matches ? details.height + 8 : 0,
    isCovered && sideways.matches ? details.right + 8 : 0,
    // The bar's padding is the width of a notch, if there is one.
    isCovered && sideways.matches ? parseFloat(getComputedStyle($('bar')).paddingRight) : 0,
  );
  if (isFirstLayout) view.reset();
  isFirstLayout = false;
  measurePanels();
}
addEventListener('resize', layout);
for (const query of [phone, sideways]) {
  query.addEventListener('change', () => {
    setOpen($('bar'), $('more'), false);
    layout();
    updateLaunch(); // only a phone dims the others
    // Turning the phone changes what fits.
    if (phone.matches && !view.isZoomedIn) showOrbit();
  });
}

/** Keeps the search results above the on-screen keyboard, which covers the page without resizing it. */
const fitKeyboard = () =>
  document.documentElement.style.setProperty('--visible-height', `${Math.round(visualViewport?.height ?? innerHeight)}px`);
visualViewport?.addEventListener('resize', fitKeyboard);
fitKeyboard();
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
  layer.draw(frame, picked.all, Math.min(pixelRatio, 2));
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
