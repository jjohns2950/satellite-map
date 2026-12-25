import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { IdentityStore, identityRows, isSameName, readIdentity, type IdentityFile } from '../src/identity.ts';
import { byId } from './helpers.ts';

const file: IdentityFile = {
  updated: '24 Dec 2026',
  fetchedAt: '2026-12-25T00:00:00.000Z',
  etag: '"a"',
  texts: [null, 'Owner A', 'Japan', 'Maker B', 'Imaging (defense)', '1 Jan 2020', '2020-001', '1998-067'],
  ids: [5, 2, 100_000],
  name: ['Five', 'Seven', 'Released'],
  owner: [1, 0, 1],
  country: [2, 0, 2],
  maker: [3, 0, 3],
  purpose: [4, 0, 4],
  launched: [5, 0, 5],
  launch: [6, 0, 6],
  piece: [6, 0, 7],
  down: [0, 0, 0],
};
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('looking up an identity', () => {
  const { find } = readIdentity(file);

  it('goes by catalog number', () => {
    expect(find(5)?.name).toBe('Five');
    expect(find(7)).toEqual({
      name: 'Seven',
      owner: null,
      country: null,
      maker: null,
      purpose: null,
      launched: null,
      launch: null,
      down: null,
    });
    expect(find(100_007)?.name).toBe('Released');
    expect(find(6)).toBeNull();
  });

  it('is no match when the two sources give different launches', () => {
    expect(find(5, '2020-001C')?.name).toBe('Five'); // piece letters shift between sources
    expect(find(5, '2021-044A')).toBeNull();
    expect(find(100_007, '1998-067XT')?.launch).toBe('2020-001');
  });

  it('does not need a launch from either source', () => {
    expect(find(5, '')?.name).toBe('Five');
    expect(find(7, '2021-044A')?.name).toBe('Seven');
  });
});

describe('names', () => {
  it.each([
    ['STARLINK-1008', 'Starlink 1008'],
    ['STARLINK-11238 [DTC]', 'Starlink 11238'],
    ['DUPLEX', 'DUPLEX'],
  ])('%s and %s are the same', (a, b) => {
    expect(isSameName(a, b)).toBe(true);
  });

  it('are different when either says more', () => {
    expect(isSameName('2021-050D', 'Beijing-3')).toBe(false);
    expect(isSameName('ISS (ZARYA)', 'Zarya')).toBe(false);
  });
});

describe('owners and makers', () => {
  it.each([
    ['SpaceX (Seattle)', 'SpaceX'],
    ['One Web (Florida)', 'One Web'],
    ['Airbus Defense and Space (F) Toulouse', 'Airbus Defense and Space'],
    ['EADS Astrium Satellites (D), Friedrichsafen', 'EADS Astrium Satellites'],
    ['Lockheed Martin Space Systems (Denver), Astronautics Operations', 'Lockheed Martin Space Systems, Astronautics Operations'],
    ['MDA (Montreal) (uncertain)', 'MDA (uncertain)'],
    ['Airbus Defense and Space (UK) and SES S.A. (Princeton)', 'Airbus Defense and Space and SES S.A.'],
    ['Intelsat S.A., US headquarters and DirecTV', 'Intelsat S.A. and DirecTV'],
    // Two offices of one company are one name.
    ['Airbus Defense and Space (F) Toulouse and Airbus Defense and Space (UK)', 'Airbus Defense and Space'],
  ])('%s is shown without the place', (gcat, shown) => {
    const { find } = readIdentity({ ...file, texts: [null, gcat, 'Japan', gcat, null, null, null, null] });
    expect(find(5)).toMatchObject({ owner: shown, maker: shown });
  });

  it.each([
    'Yunyao Aerospace Tech Co. (Tianjin) Ltd.', // the place is part of the name
    'China University of Geosciences (Wuhan)', // there is another in Beijing
    'One Web (Network Access Associates Ltd.)',
    'Direction de la defence (D7)',
  ])('%s stays as it is', (name) => {
    expect(readIdentity({ ...file, texts: [null, name, 'Japan', name, null, null, null, null] }).find(5)?.owner).toBe(name);
  });
});

describe('downloading identities', () => {
  it('waits until one is wanted, then downloads once for each set of orbits', async () => {
    const load = vi.fn(async () => file);
    const arrived = vi.fn();
    const store = new IdentityStore(load, arrived);
    expect(store.state).toBe('loading');
    expect(load).not.toHaveBeenCalled();
    store.want('monday');
    store.want('monday');
    await settle();
    store.want('monday');
    expect(load).toHaveBeenCalledTimes(1);
    expect(arrived).toHaveBeenCalledTimes(1);
    expect(store.state).toBe('ready');
    expect(store.find(5)?.name).toBe('Five');
    store.want('tuesday');
    expect(store.state).toBe('ready'); // the old one stays in use meanwhile
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('says so when the first download fails, and tries again after 30 seconds', async () => {
    const load = vi.fn(async (): Promise<unknown> => Promise.reject(new Error('offline')));
    const arrived = vi.fn();
    const store = new IdentityStore(load, arrived);
    store.want('monday');
    await settle();
    expect(store.state).toBe('failed');
    expect(arrived).toHaveBeenCalledTimes(1);
    const soon = performance.now();
    store.want('monday', soon + 1000);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(file);
    store.want('monday', soon + 31_000);
    await settle();
    expect(store.state).toBe('ready');
  });

  it('keeps the identities it has when a later download fails or cannot be read', async () => {
    const load = vi.fn(async (): Promise<unknown> => file);
    const store = new IdentityStore(load, () => {});
    store.want('monday');
    await settle();
    load.mockResolvedValue({ hello: 1 });
    store.want('tuesday');
    await settle();
    expect(store.state).toBe('ready');
    expect(store.find(5)?.name).toBe('Five');
  });
});

describe('the seed', () => {
  const seedFile = JSON.parse(readFileSync(new URL('../seed/identity.json', import.meta.url), 'utf8')) as IdentityFile;
  const { find } = readIdentity(seedFile);

  it('identifies well-known satellites', () => {
    expect(find(20580)).toMatchObject({ name: 'Hubble Space Telescope', country: 'USA', launched: '24 Apr 1990' });
    expect(find(25544)?.name).toBe('Zarya');
  });
});

describe('the details', () => {
  const known = {
    name: 'NOAA-20',
    owner: 'NOAA',
    country: 'USA',
    maker: 'Ball Aerospace',
    purpose: 'Weather (civil government)',
    launched: '18 Nov 2017',
    launch: '2017-073',
    down: null,
  };
  const omm = { ...byId(43013), OBJECT_NAME: 'NOAA 20', OBJECT_ID: '2017-073A' };
  const labels = (rows: [string, string][]) => rows.map(([label]) => label);

  it('list purpose, owner, country, maker and launch date', () => {
    expect(identityRows(known, omm)).toEqual([
      ['Purpose', 'Weather (civil government)'],
      ['Owner', 'NOAA'],
      ['Country', 'USA'],
      ['Maker', 'Ball Aerospace'],
      ['Launch date', '18 Nov 2017'],
    ]);
  });

  it('say unknown for everything where there is no match', () => {
    expect(identityRows(null, omm)).toEqual([
      ['Purpose', 'unknown'],
      ['Owner', 'unknown'],
      ['Country', 'unknown'],
      ['Maker', 'unknown'],
    ]);
  });

  it('say unknown for a single thing GCAT does not have', () => {
    expect(identityRows({ ...known, maker: null }, omm)).toContainEqual(['Maker', 'unknown']);
    expect(labels(identityRows({ ...known, launched: null }, omm))).not.toContain('Launch date'); // the year is shown
  });

  it('say when GCAT has it as no longer in orbit', () => {
    expect(identityRows({ ...known, down: '3 Jul 2024' }, omm).at(-1)).toEqual(['Came down', '3 Jul 2024']);
  });

  it('start with the name in GCAT if it is another one', () => {
    expect(identityRows(known, { ...omm, OBJECT_NAME: '2017-073A' })[0]).toEqual(['GCAT name', 'NOAA-20']);
  });

  it('say that a space station is described by its first module', () => {
    expect(identityRows({ ...known, name: 'Zarya' }, byId(25544))[0]).toEqual(['First module', 'Zarya']);
  });

  it('give the launch number only where CelesTrak has none', () => {
    const released = { ...omm, OBJECT_ID: '1998-067XT' };
    expect(identityRows(known, released)).toContainEqual(['Launch number', '2017-073']);
    expect(labels(identityRows({ ...known, launch: null }, released))).not.toContain('Launch number');
    expect(labels(identityRows(known, omm))).not.toContain('Launch number');
  });
});
