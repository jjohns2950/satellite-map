// Turns tables from GCAT, Jonathan McDowell's General Catalog of Artificial Space Objects
// (https://planet4589.org/space/gcat, CC BY 4.0), into the one compact file the map looks satellites up in.

/**
 * GCAT's tables as text. `satcat` is the main list and `psatcat` adds the purpose of payloads. The `100k`
 * ones continue both from catalog number 100000. `orgs` spells out the codes for owners, makers and countries.
 * @typedef {{ satcat: string, satcat100k: string, psatcat: string, psatcat100k: string, orgs: string }} GcatTables
 */

/**
 * One entry per object in every array but `texts`. Texts repeat a lot, so columns of numbers point into
 * `texts`, where entry 0 is null and stands for unknown.
 * @typedef {{
 *   updated: string | null, fetchedAt: string, etag: string | null,
 *   texts: (string | null)[],
 *   ids: number[], name: string[],
 *   owner: number[], country: number[], maker: number[], purpose: number[], launched: number[],
 *   launch: number[], piece: number[], down: number[],
 * }} IdentityFile
 */

const COLUMNS = {
  satcat: ['JCAT', 'Satcat', 'Launch_Tag', 'Piece', 'Type', 'Name', 'LDate', 'DDate', 'Status', 'Owner', 'State', 'Manufacturer'],
  psatcat: ['JCAT', 'Class', 'Category'],
  orgs: ['Code', 'ShortName', 'Name', 'ShortEName', 'EName'],
};

/** GCAT's codes for what a satellite is for and who runs it, in its own words, shortened. */
const CATEGORIES = new Map([
  ['AST', 'astronomy'],
  ['BIO', 'biology'],
  ['CAL', 'calibration'],
  ['COM', 'communications'],
  ['EDU', 'education'],
  ['EOSCI', 'Earth science'],
  ['EW', 'missile early warning'],
  ['GEOD', 'geodesy'],
  ['IMG', 'imaging'],
  ['IMG-R', 'radar imaging'],
  ['INF', 'infrastructure'],
  ['MET', 'weather'],
  ['MET-RO', 'weather by radio occultation'],
  ['MGRAV', 'microgravity experiments'],
  ['MISC', 'miscellaneous'],
  ['NAV', 'navigation'],
  ['PLAN', 'deep space'],
  ['RB', 'rocket body'],
  ['RV', 'reentry vehicle'],
  ['SCI', 'science'],
  ['SIG', 'signals intelligence'],
  ['SS', 'human spaceflight'],
  ['TARG', 'target for tests'],
  ['TECH', 'technology and training'],
  ['WEAPON', 'weapon'],
]);
const CLASSES = new Map([
  ['A', 'amateur, academic or non-profit'],
  ['B', 'commercial'],
  ['C', 'civil government'],
  ['D', 'defense'],
]);
/** What the first letter of an object's type says about one with no payload entry. */
const NOT_PAYLOADS = new Map([
  ['R', 'None (rocket stage)'],
  ['C', 'None (spacecraft component)'],
  ['D', 'None (debris)'],
]);
/** Status codes of objects that came down, never got up, or do not exist. */
const GONE = new Set(['R', 'R?', 'D', 'L', 'L?', 'S', 'F', 'AF', 'AS', 'AR', 'AR IN', 'E', 'TFR', 'ERR']);
const COUNTRY_FIXES = new Map([
  ['Phillipines', 'Philippines'],
  ['Balaeric Is.', 'Balearic Islands'],
  ['Solomon Is.', 'Solomon Islands'],
  ['China(Hong Kong)', 'China (Hong Kong)'],
]);

const MIN_OBJECTS = 25_000;
const MIN_PURPOSES = 15_000;

/**
 * Rows of a GCAT table, with only the columns asked for. Values keep their padding.
 * @param {string} name
 * @param {string} text
 * @param {string[]} columns
 */
function parseTable(name, text, columns) {
  const lines = text.split(/\r?\n/);
  const header = lines[0].replace(/^#/, '').split('\t');
  const missing = columns.filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`${name} is missing columns: ${missing.join(', ')}`);
  const at = columns.map((c) => header.indexOf(c));
  return lines
    .slice(1)
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const cells = line.split('\t');
      return /** @type {Record<string, string>} */ (Object.fromEntries(columns.map((c, i) => [c, cells[at[i]] ?? ''])));
    });
}

/** GCAT writes "-" for nothing. */
const filled = (/** @type {string} */ s) => (['', '-', '?'].includes(s.trim()) ? null : s.trim());
const capitalize = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);

/** "2014 Sep 27" as "27 Sep 2014". Null for anything less exact. */
const dateText = (/** @type {string} */ s) => {
  const m = /^(\d{4}) ([A-Z][a-z]{2}) +(\d{1,2})$/.exec(s.trim());
  return m ? `${m[3]} ${m[2]} ${m[1]}` : null;
};

/** As much of a date as GCAT gives, such as "Jan 1958 (uncertain)" for "1958 Jan?". */
const downText = (/** @type {string} */ s) => {
  const m = /^(\d{4})(?: ([A-Z][a-z]{2}))?(?: +(\d{1,2}))?/.exec(s.trim());
  if (!m) return 'date unknown';
  return [m[3], m[2], m[1]].filter(Boolean).join(' ') + (s.includes('?') ? ' (uncertain)' : '');
};

const launchOf = (/** @type {string} */ s) => /^\d{4}-\d{3}(?!\d)/.exec(s)?.[0] ?? null;

/**
 * What a satellite is for and who for, from GCAT's Class and Category codes. Null if any part is not known.
 * An asterisk only says that its orbit was once secret.
 * @param {string} cls
 * @param {string} category
 */
export function purposeText(cls, category) {
  const uses = category.trim().split('/').map((c) => CATEGORIES.get(c.replace(/[?*]/g, '')));
  if (uses.includes(undefined)) return null;
  const users = [...cls.trim()].flatMap((c) => CLASSES.get(c) ?? []);
  return [
    capitalize(uses.join(', ')),
    users.length > 0 ? ` (${users.join(' and ')})` : '',
    category.includes('?') ? ', uncertain' : '',
  ].join('');
}

/**
 * Lists every object still in space that GCAT ties to a US catalog number for certain, and those in `alsoIds`
 * even if they have come down.
 * @param {GcatTables} tables
 * @param {{ fetchedAt?: string, etag?: string | null, alsoIds?: readonly number[] }} [source]
 * @returns {IdentityFile}
 */
export function buildIdentity(tables, { fetchedAt = new Date().toISOString(), etag = null, alsoIds = [] } = {}) {
  const wanted = new Set(alsoIds);
  const objects = [
    ...parseTable('satcat', tables.satcat, COLUMNS.satcat),
    ...parseTable('satcat100k', tables.satcat100k, COLUMNS.satcat),
  ];
  const payloads = new Map(
    [
      ...parseTable('psatcat', tables.psatcat, COLUMNS.psatcat),
      ...parseTable('psatcat100k', tables.psatcat100k, COLUMNS.psatcat),
    ].map((p) => [p.JCAT.trim(), p]),
  );
  const orgs = new Map(parseTable('orgs', tables.orgs, COLUMNS.orgs).map((o) => [o.Code.trim(), o]));

  const orgName = (/** @type {string} */ code) => {
    const org = orgs.get(code);
    return org ? (filled(org.EName) ?? filled(org.Name) ?? filled(org.ShortName)) : null;
  };
  const countryName = (/** @type {string} */ code) => {
    const org = orgs.get(code);
    const name = org ? (filled(org.ShortEName) ?? filled(org.ShortName)) : null;
    return name && (COUNTRY_FIXES.get(name) ?? name);
  };
  /**
   * Spells out codes such as "GSFC/NOAA". A question mark means GCAT is unsure.
   * @param {string} codes
   * @param {(code: string) => string | null} nameOf
   */
  const spell = (codes, nameOf) => {
    const names = codes.trim().split('/').map((code) => {
      const name = nameOf(code.replace('?', ''));
      return name && code.endsWith('?') ? `${name} (uncertain)` : name;
    });
    return names.includes(null) ? null : names.join(' and ');
  };

  /** @type {(string | null)[]} */
  const texts = [null];
  const indexes = new Map([[/** @type {string | null} */ (null), 0]]);
  const add = (/** @type {string | null} */ text) => {
    let index = indexes.get(text);
    if (index === undefined) {
      index = texts.push(text) - 1;
      indexes.set(text, index);
    }
    return index;
  };

  /** @type {IdentityFile} */
  const file = {
    updated: dateText(/^# Updated (\d{4} \w{3} +\d+)/m.exec(tables.satcat)?.[1] ?? ''),
    fetchedAt,
    etag,
    texts,
    ids: [],
    name: [],
    owner: [],
    country: [],
    maker: [],
    purpose: [],
    launched: [],
    launch: [],
    piece: [],
    down: [],
  };
  const kept = objects
    // Where GCAT cannot tell which tracked object a satellite is, Satcat holds "NNA" and not a number. GCAT's
    // own serial number, JCAT, still looks like a match for some of those, so it must not be used.
    .filter((o) => /^\d+$/.test(o.Satcat.trim()))
    // The ninth character of the type is "?" if the match is a guess. Z marks entries with no real object.
    .filter((o) => o.Type[8] !== '?' && o.Type[0] !== 'Z')
    .map((o) => ({ ...o, id: Number(o.Satcat), isGone: GONE.has(o.Status.trim()) }))
    .filter((o) => !o.isGone || wanted.has(o.id))
    .sort((a, b) => a.id - b.id);
  let last = 0;
  for (const o of kept) {
    const payload = payloads.get(o.JCAT.trim());
    // X: which launch it came from is not known. U: that is a likely guess.
    const date = o.Type[8] === 'X' ? null : dateText(o.LDate);
    file.ids.push(o.id - last);
    last = o.id;
    file.name.push(o.Name.trim());
    file.owner.push(add(spell(o.Owner, orgName)));
    file.country.push(add(spell(o.State, countryName)));
    file.maker.push(add(spell(o.Manufacturer, orgName)));
    file.purpose.push(add(payload ? purposeText(payload.Class, payload.Category) : (NOT_PAYLOADS.get(o.Type[0]) ?? null)));
    file.launched.push(add(date && o.Type[8] === 'U' ? `${date} (uncertain)` : date));
    file.launch.push(add(o.Type[8] === 'X' ? null : launchOf(o.Launch_Tag)));
    file.piece.push(add(launchOf(o.Piece)));
    file.down.push(add(o.isGone ? downText(o.DDate) : null));
  }
  return file;
}

const LISTS = /** @type {const} */ (
  ['ids', 'name', 'owner', 'country', 'maker', 'purpose', 'launched', 'launch', 'piece', 'down']
);

/**
 * Whether a file is complete enough to publish in place of the last one.
 * @param {unknown} value
 * @returns {{ ok: true, count: number } | { ok: false, reason: string }}
 */
export function checkIdentity(value) {
  if (typeof value !== 'object' || value === null) return { ok: false, reason: 'not an identity file' };
  const file = /** @type {Partial<IdentityFile>} */ (value);
  const count = file.ids?.length ?? 0;
  const bad = LISTS.filter((k) => !Array.isArray(file[k]) || file[k].length !== count);
  if (bad.length > 0) return { ok: false, reason: `missing or uneven columns: ${bad.join(', ')}` };
  if (!Array.isArray(file.texts)) return { ok: false, reason: 'missing texts' };
  if (count < MIN_OBJECTS) return { ok: false, reason: `only ${count} objects, expected at least ${MIN_OBJECTS}` };
  const purposes = /** @type {number[]} */ (file.purpose).filter((p) => p !== 0).length;
  if (purposes < MIN_PURPOSES) {
    return { ok: false, reason: `only ${purposes} purposes, expected at least ${MIN_PURPOSES}` };
  }
  return { ok: true, count };
}
