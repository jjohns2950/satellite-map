// Reads the orbits of satellites that the public US data leaves out. Hobbyists of the SeeSat-L list observe
// them, and Mike McCants publishes the results (https://mmccants.org/tles/) in the older TLE format. The map
// gets them with the same fields as CelesTrak's, so everything after this treats both alike.

/**
 * One orbit, with CelesTrak's field names. OBSERVED is when the object was last seen, or null if unknown.
 * @typedef {{
 *   OBJECT_NAME: string, OBJECT_ID: string, EPOCH: string, NORAD_CAT_ID: number, ELEMENT_SET_NO: number,
 *   MEAN_MOTION: number, ECCENTRICITY: number, INCLINATION: number, RA_OF_ASC_NODE: number,
 *   ARG_OF_PERICENTER: number, MEAN_ANOMALY: number, BSTAR: number, MEAN_MOTION_DOT: number,
 *   MEAN_MOTION_DDOT: number,
 * }} Orbit
 * @typedef {{ observed?: string | null, daily?: string | null }} Etags
 * @typedef {{ fetchedAt: string, etags: Etags, objects: (Orbit & { OBSERVED: string | null })[] }} HobbyistFile
 */

const MIN_OBJECTS = 300;
const DAY_MS = 86_400_000;

const isValid = (/** @type {string} */ line) =>
  line.length >= 69 && [...line.slice(0, 68)].reduce((n, c) => n + (c === '-' ? 1 : Number(c) || 0), 0) % 10 === Number(line[68]);

/** TLEs have room for five digits. From 100000 on, a letter stands for the first two, skipping I and O. */
function catalogNumber(/** @type {string} */ text) {
  const letter = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.indexOf(text[0]);
  return letter < 0 ? Number(text) : (letter + 10) * 10_000 + Number(text.slice(1));
}

/** Two-digit years run from 1957, the first launch, to 2056. */
const fullYear = (/** @type {string} */ yy) => Number(yy) + (Number(yy) < 57 ? 2000 : 1900);

/** "26350.25000000", a year and the day in it, as a UTC time to the microsecond. */
function epochText(/** @type {string} */ text) {
  const days = Number(text.slice(2)) - 1;
  const day = Math.floor(days);
  const micros = Math.round((days - day) * DAY_MS * 1000);
  const time = new Date(Date.UTC(fullYear(text.slice(0, 2)), 0, 1) + day * DAY_MS + Math.floor(micros / 1000));
  return time.toISOString().slice(0, 23) + String(micros % 1000).padStart(3, '0');
}

/** " 12345-4" as 0.12345e-4. */
function shortNumber(/** @type {string} */ text) {
  const m = /^([-+ ]?)(\d{5})([-+]\d)$/.exec(text);
  return m ? Number(`${m[1] === '-' ? '-' : ''}0.${m[2]}e${m[3]}`) : NaN;
}

/** Numbers from 90000 to 99999 are the observers' own, for objects they have not matched to the catalog. */
const isTemporary = (/** @type {number} */ id) => id >= 90_000 && id < 100_000;

/**
 * Every object in a file of names and TLEs. Lines that fail their checksum are skipped.
 * @param {string} text
 * @returns {Orbit[]}
 */
export function parseTles(text) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((one, i) => {
    const two = lines[i + 1] ?? '';
    if (!one.startsWith('1 ') || !two.startsWith('2 ') || !isValid(one) || !isValid(two)) return [];
    const id = catalogNumber(one.slice(2, 7));
    const launch = /^(\d\d)(\d{3})([A-Z]{1,3})$/.exec(one.slice(9, 17).trim());
    const name = (lines[i - 1] ?? '').trim();
    const orbit = {
      OBJECT_NAME: name.replace(/\bStarSh\b/, 'Starshield') || String(id),
      // Observers give temporary numbers a made-up launch as well.
      OBJECT_ID: launch && !isTemporary(id) ? `${fullYear(launch[1])}-${launch[2]}${launch[3]}` : '',
      EPOCH: epochText(one.slice(18, 32)),
      NORAD_CAT_ID: id,
      ELEMENT_SET_NO: Number(one.slice(64, 68)),
      MEAN_MOTION: Number(two.slice(52, 63)),
      ECCENTRICITY: Number(`0.${two.slice(26, 33).trim()}`),
      INCLINATION: Number(two.slice(8, 16)),
      RA_OF_ASC_NODE: Number(two.slice(17, 25)),
      ARG_OF_PERICENTER: Number(two.slice(34, 42)),
      MEAN_ANOMALY: Number(two.slice(43, 51)),
      BSTAR: shortNumber(one.slice(53, 61)),
      MEAN_MOTION_DOT: Number(one.slice(33, 43)),
      MEAN_MOTION_DDOT: shortNumber(one.slice(44, 52)),
    };
    return [orbit];
  });
}

/**
 * Combines the two files. `observed` has every object as last seen. `daily` has some of them, mostly in high
 * orbits, carried forward to today, which places them better but hides how long ago they were seen.
 * @param {string} observed
 * @param {string} daily
 * @param {{ fetchedAt: string, etags: Etags }} source
 * @returns {HobbyistFile}
 */
export function buildHobbyist(observed, daily, { fetchedAt, etags }) {
  const seen = parseTles(observed);
  const forward = new Map(parseTles(daily).map((o) => [o.NORAD_CAT_ID, o]));
  const objects = seen.map((o) => ({ ...(forward.get(o.NORAD_CAT_ID) ?? o), OBSERVED: /** @type {string | null} */ (o.EPOCH) }));
  for (const o of seen) forward.delete(o.NORAD_CAT_ID);
  objects.push(...[...forward.values()].map((o) => ({ ...o, OBSERVED: null })));
  return { fetchedAt, etags, objects };
}

/**
 * Whether a file is complete enough to publish in place of the last one.
 * @param {unknown} value
 * @returns {{ ok: true, count: number } | { ok: false, reason: string }}
 */
export function checkHobbyist(value) {
  const objects = /** @type {Partial<HobbyistFile> | null} */ (value)?.objects;
  if (!Array.isArray(objects)) return { ok: false, reason: 'not a file of hobbyist orbits' };
  const count = objects.length;
  if (count < MIN_OBJECTS) return { ok: false, reason: `only ${count} objects, expected at least ${MIN_OBJECTS}` };
  return { ok: true, count };
}
