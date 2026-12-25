import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildIdentity, checkIdentity, purposeText, type GcatTables } from '../scripts/identity.mjs';
import { readIdentity } from '../src/identity.ts';

const read = (name: string) => readFileSync(new URL(`fixtures/gcat/${name}.tsv`, import.meta.url), 'utf8');
/** Real rows cut from GCAT, 24 Dec 2026 (J. McDowell, planet4589.org/space/gcat, CC BY 4.0). */
const tables: GcatTables = {
  satcat: read('satcat'),
  satcat100k: read('satcat100k'),
  psatcat: read('psatcat'),
  psatcat100k: read('psatcat100k'),
  orgs: read('orgs'),
};
const file = buildIdentity(tables);
const { find, updated } = readIdentity(file);

describe('building identities from GCAT', () => {
  it('gives owner, country, maker, purpose and launch', () => {
    expect(find(40258)).toEqual({
      name: 'Luch',
      owner: "Federal'naya sluzhba bezopasnosti Rossiyskoy Federatsii",
      country: 'Russia',
      maker: 'OAO M. Reshetnev Information Satellite Systems',
      purpose: 'Communications, signals intelligence (defense)',
      launched: '27 Sep 2014',
      launch: '2014-058',
      down: null,
    });
  });

  it('names every owner of a shared satellite', () => {
    expect(find(43013)?.owner).toBe(
      'NASA Goddard Space Flight Center and National Oceanic and Atmospheric Administration',
    );
  });

  it('covers six-digit catalog numbers', () => {
    expect(find(100000)).toMatchObject({ name: 'Saramago', owner: 'LusoSpace', country: 'Portugal' });
  });

  it('gives the real launch of a satellite released from the ISS', () => {
    expect(find(66906)).toMatchObject({ name: 'DUPLEX', launched: '14 Sep 2025', launch: '2025-208' });
  });

  it('says when GCAT is unsure of a maker or a purpose', () => {
    expect(find(19751)?.maker).toBe('Omsk Aviation Plant (uncertain)');
    expect(find(28737)?.purpose).toBe('Technology and training (civil government), uncertain');
  });

  it('says what an object with no payload entry is', () => {
    expect(find(66515)?.purpose).toBe('None (spacecraft component)');
    expect(find(119)).toMatchObject({ purpose: 'None (debris)', maker: null, launch: null });
  });

  it('leaves out matches GCAT has not settled or calls a guess', () => {
    expect(file.name).not.toContain('Tianxiang 1'); // no US number assigned, though its own serial is 44310
    expect(find(44310)).toBeNull();
    expect(find(61768)).toBeNull();
  });

  it('leaves out what has come down', () => {
    expect(find(1)).toBeNull();
    expect(find(2)).toBeNull();
  });

  it('keeps what has come down if the map still shows it, with the date', () => {
    const edit = (from = '', to = '') => {
      expect(tables.satcat).toContain(from);
      return readIdentity(buildIdentity({ ...tables, satcat: tables.satcat.replace(from, to) }, { alsoIds: [1, 2] })).find;
    };
    expect(edit()(1)).toMatchObject({ purpose: 'None (rocket stage)', down: '1 Dec 1957 (uncertain)' });
    expect(edit()(2)?.down).toBe('4 Jan 1958 (uncertain)');
    expect(edit('1958 Jan  4?', '1958 Jan  4 1210')(2)?.down).toBe('4 Jan 1958');
    expect(edit('1958 Jan  4?', '1958 Jan?')(2)?.down).toBe('Jan 1958 (uncertain)');
    expect(edit('1958 Jan  4?', '1958?')(2)?.down).toBe('1958 (uncertain)');
    expect(edit('1958 Jan  4?', '-')(2)?.down).toBe('date unknown');
    expect(edit()(40258)?.down).toBeNull();
  });

  it("carries the date of GCAT's own update", () => {
    expect(updated).toBe('24 Dec 2026');
  });

  it('stops on a missing column rather than publishing blanks', () => {
    const satcat = tables.satcat.replace('Manufacturer', 'Maker');
    expect(() => buildIdentity({ ...tables, satcat })).toThrow('satcat is missing columns: Manufacturer');
    expect(() => buildIdentity({ ...tables, orgs: '<html>Not found</html>' })).toThrow('orgs is missing columns');
  });

  it('corrects country names that GCAT misspells', () => {
    const country = (name: string) => {
      const orgs = tables.orgs.replace('Portugal\tPortuguese', `${name}\tPortuguese`);
      expect(orgs).toContain(`\t${name}\t`);
      return readIdentity(buildIdentity({ ...tables, orgs })).find(100000)?.country;
    };
    expect(country('Phillipines')).toBe('Philippines');
    expect(country('China(Hong Kong)')).toBe('China (Hong Kong)');
  });

  it('is unknown where the date or launch is not certain', () => {
    const edit = (from: string, to: string) => {
      expect(tables.satcat).toContain(from);
      return readIdentity(buildIdentity({ ...tables, satcat: tables.satcat.replace(from, to) })).find;
    };
    expect(edit('Olimp-K No. 11L\t2014 Sep 27', 'Olimp-K No. 11L\t2014 Sep?')(40258)?.launched).toBeNull();
    // Flag X: the launch it came from is not known.
    expect(edit('P   G       \tLuch', 'P   G   X   \tLuch')(40258)).toMatchObject({ launched: null, launch: null });
    // Flag U: a station cargo item given to a likely launch.
    expect(edit('P    D      \tDUPLEX', 'P    D  U   \tDUPLEX')(66906)?.launched).toBe('14 Sep 2025 (uncertain)');
  });
});

describe('purpose', () => {
  it.each([
    ['B', 'COM', 'Communications (commercial)'],
    ['CD', 'NAV/COM', 'Navigation, communications (civil government and defense)'],
    ['A', 'TECH*', 'Technology and training (amateur, academic or non-profit)'],
    ['D', 'SIG?', 'Signals intelligence (defense), uncertain'],
    ['-', 'MET-RO', 'Weather by radio occultation'],
  ])('%s and %s is "%s"', (cls, category, text) => {
    expect(purposeText(cls, category)).toBe(text);
  });

  it.each([['B', '-'], ['B', ''], ['B', 'NEWCODE'], ['B', 'COM/NEWCODE']])('%s and "%s" is unknown', (cls, category) => {
    expect(purposeText(cls, category)).toBeNull();
  });
});

describe('checking a file before it is published', () => {
  const column = <T>(n: number, value: T) => Array.from({ length: n }, () => value);
  const big = (n: number, purposes = n) => ({
    ...file,
    texts: [null, 'x'] as (string | null)[],
    ids: column(n, 1),
    name: column(n, 'x'),
    ...Object.fromEntries(['owner', 'country', 'maker', 'launched', 'launch', 'piece', 'down'].map((k) => [k, column(n, 1)])),
    purpose: [...column(purposes, 1), ...column(n - purposes, 0)],
  });

  it('accepts a full one', () => {
    expect(checkIdentity(big(25_000))).toEqual({ ok: true, count: 25_000 });
  });

  it.each([
    ['a cut-off catalog', big(24_999), 'only 24999 objects'],
    ['purposes that failed to match', big(25_000, 14_999), 'only 14999 purposes'],
    ['columns of different lengths', { ...big(25_000), owner: [1] }, 'owner'],
    ['something else', { hello: 1 }, 'ids'],
    ['nothing', null, 'not an identity file'],
  ])('rejects %s', (_name, value, reason) => {
    const check = checkIdentity(value);
    expect(check.ok).toBe(false);
    expect(check.ok || check.reason).toContain(reason);
  });
});
