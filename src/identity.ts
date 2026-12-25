import type { IdentityFile } from '../scripts/identity.mjs';
import { STATIONS } from './classes.ts';
import { launchId, type Omm } from './omm.ts';

export type { IdentityFile };

const RETRY_MS = 30_000;

/** What GCAT says about a satellite. Null is unknown. */
export interface Identity {
  name: string;
  owner: string | null;
  country: string | null;
  maker: string | null;
  purpose: string | null;
  /** Launch date, such as 27 Sep 2014. */
  launched: string | null;
  /** Launch ID, such as 2014-058. */
  launch: string | null;
  /** When it came down. Null if it is still in space. */
  down: string | null;
}

export interface Identities {
  /** Date of GCAT's own update. */
  updated: string | null;
  find(id: number, designator?: string): Identity | null;
}

/**
 * GCAT lists some offices of a company as organizations of their own, such as "SpaceX (Seattle)" and "Airbus
 * Defense and Space (F) Toulouse". These are the ones on the map. A place inside a name, as in "Yunyao
 * Aerospace Tech Co. (Tianjin) Ltd.", belongs to it.
 */
const PLACES = [
  ...['Boulder', 'Denver', 'Florida', 'Louisville', 'Princeton', 'Seattle', 'Sunnyvale', 'US'],
  ...['Castilla-La Mancha', 'D', 'F', 'I', 'Isle of Man', 'Luxembourg', 'The Hague', 'UK'],
  ...['Dubai', 'Kuwait', 'Montreal', 'Shenzhen', 'Tel-Aviv'],
];
const PLACE = new RegExp(
  `(?: \\((?:${PLACES.join('|')})\\)(?:,? (?:Bremen|Friedrichsafen|Toulouse))?|, US headquarters)(?=$|,| and | \\(uncertain\\))`,
  'g',
);
/** Two offices of one company, joined by "and", become one name. */
const withoutPlace = (name: string | null) => name && name.replace(PLACE, '').replace(/^(.+) and \1$/, '$1');

/** Opens an identity file. Throws if it is not one. */
export function readIdentity(file: IdentityFile): Identities {
  const rows = new Map<number, number>();
  let id = 0;
  file.ids.forEach((step, row) => rows.set((id += step), row));
  const { texts } = file;
  return {
    updated: file.updated,
    /**
     * The match for a catalog number, or null. `designator` is CelesTrak's international designator, such as
     * 2014-058A: if it names another launch than GCAT does, the two are not talking about the same satellite.
     */
    find(id, designator = '') {
      const row = rows.get(id);
      if (row === undefined) return null;
      const theirs = /^\d{4}-\d{3}(?!\d)/.exec(designator)?.[0];
      const ours = texts[file.piece[row]];
      if (theirs && ours && theirs !== ours) return null;
      return {
        name: file.name[row],
        owner: withoutPlace(texts[file.owner[row]]),
        country: texts[file.country[row]],
        maker: withoutPlace(texts[file.maker[row]]),
        purpose: texts[file.purpose[row]],
        launched: texts[file.launched[row]],
        launch: texts[file.launch[row]],
        down: texts[file.down[row]],
      };
    },
  };
}

/** Whether two names differ only in case, punctuation or a note in square brackets. */
export function isSameName(a: string, b: string): boolean {
  const plain = (s: string) => s.replace(/\[.*?\]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plain(a) === plain(b);
}

/** What the details say about who and what a satellite is, as labels and values. */
export function identityRows(identity: Identity | null, omm: Omm): [label: string, value: string][] {
  const rows: [string, string][] = [];
  if (identity && STATIONS.has(omm.NORAD_CAT_ID)) rows.push(['First module', identity.name]);
  else if (identity && !isSameName(identity.name, omm.OBJECT_NAME)) rows.push(['GCAT name', identity.name]);
  rows.push(
    ['Purpose', identity?.purpose ?? 'unknown'],
    ['Owner', identity?.owner ?? 'unknown'],
    ['Country', identity?.country ?? 'unknown'],
    ['Maker', identity?.maker ?? 'unknown'],
  );
  if (identity?.launched) rows.push(['Launch date', identity.launched]);
  if (identity?.launch && launchId(omm) === null) rows.push(['Launch number', identity.launch]);
  if (identity?.down) rows.push(['Came down', identity.down]);
  return rows;
}

/**
 * The identity file, downloaded the first time a satellite is selected and again when newer orbits arrive.
 * If a download fails, what was there stays in use, and it is tried again after 30 seconds if still wanted.
 */
export class IdentityStore {
  state: 'loading' | 'ready' | 'failed' = 'loading';
  private current: Identities | null = null;
  /** The orbits that the last download, finished or not, was for. */
  private asked: string | null = null;
  private retryAt = Infinity;
  private readonly load: () => Promise<unknown>;
  private readonly changed: () => void;

  /** `changed` is called when `state` or the identities have changed. */
  constructor(load: () => Promise<unknown>, changed: () => void) {
    this.load = load;
    this.changed = changed;
  }

  get updated(): string | null {
    return this.current?.updated ?? null;
  }

  /** `key` names the orbits on the map. */
  want(key: string, now = performance.now()) {
    if (key === this.asked && now < this.retryAt) return;
    this.asked = key;
    this.retryAt = Infinity;
    this.load()
      .then((file) => {
        this.current = readIdentity(file as IdentityFile);
        this.state = 'ready';
      })
      .catch(() => {
        this.retryAt = performance.now() + RETRY_MS;
        if (!this.current) this.state = 'failed';
      })
      .finally(this.changed);
  }

  find(id: number, designator?: string): Identity | null {
    return this.current?.find(id, designator) ?? null;
  }
}
