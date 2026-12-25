import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IdentityFile } from '../scripts/identity.mjs';
import { GCAT_URL, updateIdentity } from '../scripts/update-identity.mjs';
import { isOverdue } from '../scripts/update-source.mjs';

const seedText = readFileSync(new URL('../seed/identity.json', import.meta.url), 'utf8');
const seedFile = JSON.parse(seedText) as IdentityFile;
const siteUrl = 'https://example.test/satellite-map/';
const now = () => new Date('2026-12-28T12:00:00Z');
const hoursAgo = (h: number) => new Date(now().getTime() - h * 3_600_000).toISOString();
const live = (hours: number) => JSON.stringify({ ...seedFile, fetchedAt: hoursAgo(hours), etag: '"old"' });

/** Tables as big as the real ones, from one real row repeated under other catalog numbers. */
const tables = (() => {
  const read = (name: string) => readFileSync(new URL(`fixtures/gcat/${name}.tsv`, import.meta.url), 'utf8');
  const repeat = (name: string, edit: (line: string, id: string) => string) => {
    const text = read(name);
    const line = text.split('\n').find((l) => l.startsWith('S40258'))!;
    return text + Array.from({ length: 25_000 }, (_, i) => edit(line, String(50_000 + i))).join('\n');
  };
  return {
    satcat: repeat('satcat', (line, id) => line.replaceAll('40258', id)),
    psatcat: repeat('psatcat', (line, id) => line.replaceAll('40258', id)),
    satcat100k: read('satcat100k'),
    psatcat100k: read('psatcat100k'),
    orgs: read('orgs'),
  } as Record<string, string>;
})();

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'satmap-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));
const written = async () => JSON.parse(await readFile(join(dir, 'identity.json'), 'utf8')) as IdentityFile;

/** Answers for the live site and for GCAT, and a record of what GCAT was asked for. */
function web(site: () => Response, gcat: (name: string) => Response) {
  const asked: { name: string; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(siteUrl)) return site();
    expect(url.startsWith(GCAT_URL)).toBe(true);
    const name = url.match(/(\w+)\.tsv$/)![1];
    asked.push({ name, headers: init?.headers as Record<string, string> });
    return gcat(name);
  }) as unknown as typeof fetch;
  return { asked, run: () => updateIdentity({ siteUrl, fetchImpl, outDir: dir, now }) };
}
const status = (code: number) => () => new Response(code === 304 ? null : 'x', { status: code });
const good = (name: string) => new Response(tables[name], { headers: { etag: '"new"' } });

describe('updating identities from GCAT', () => {
  it('keeps the live copy without asking GCAT if it is less than a day old', async () => {
    const { asked, run } = web(() => new Response(live(5)), good);
    expect((await run()).status).toBe('kept');
    expect(asked).toEqual([]);
    expect(await written()).toEqual(JSON.parse(live(5)));
  });

  it('asks once, for changes only, when the live copy is older', async () => {
    const { asked, run } = web(() => new Response(live(30)), status(304));
    expect((await run()).status).toBe('kept');
    expect(asked).toHaveLength(1);
    expect(asked[0].name).toBe('satcat');
    expect(asked[0].headers['If-None-Match']).toBe('"old"');
    expect(asked[0].headers['User-Agent']).toContain('https://github.com/');
    expect(await written()).toEqual(JSON.parse(live(30)));
  });

  it('publishes new data, with one request for each table', async () => {
    const { asked, run } = web(() => new Response(live(30)), good);
    expect(await run()).toEqual({ status: 'updated', count: 25_009 });
    expect(asked.map((a) => a.name).sort()).toEqual(['orgs', 'psatcat', 'psatcat100k', 'satcat', 'satcat100k']);
    expect(await written()).toMatchObject({ fetchedAt: now().toISOString(), etag: '"new"', updated: '24 Dec 2026' });
  });

  it('includes what has come down if hobbyists still list it', async () => {
    await writeFile(join(dir, 'hobbyist.json'), JSON.stringify({ objects: [{ NORAD_CAT_ID: 2 }] }));
    const { run } = web(status(404), good);
    expect(await run()).toEqual({ status: 'updated', count: 25_010 });
  });

  it('downloads everything the first time, when the site has no copy', async () => {
    const { asked, run } = web(status(404), good);
    expect((await run()).status).toBe('updated');
    expect(asked[0].headers).not.toHaveProperty('If-None-Match');
  });

  it('replaces a live copy it cannot read', async () => {
    const { run } = web(() => new Response('<html>'), good);
    expect((await run()).status).toBe('updated');
  });

  it.each([
    ['is down', status(503)],
    ['refuses', status(403)],
    ['cannot be reached', () => { throw new TypeError('fetch failed'); }],
    ['sends a cut-off table', (name: string) => (name === 'satcat' ? new Response(tables.satcat.slice(0, 200_000)) : good(name))],
    ['sends a web page', () => new Response('<html>Moved</html>')],
    ['fails partway', (name: string) => (name === 'orgs' ? status(500)() : good(name))],
  ])('keeps the live copy when GCAT %s', async (_name, gcat) => {
    const { run } = web(() => new Response(live(30)), gcat);
    const outcome = await run();
    expect(outcome.status).toBe('failed');
    expect(await written()).toEqual(JSON.parse(live(30)));
  });

  it('uses the seed when GCAT fails and the site has no copy', async () => {
    const { run } = web(status(404), status(503));
    expect((await run()).status).toBe('failed');
    expect(await readFile(join(dir, 'identity.json'), 'utf8')).toBe(seedText);
  });

  it('stops rather than replacing live data when neither the site nor GCAT can be reached', async () => {
    const { run } = web(status(503), status(503));
    await expect(run()).rejects.toThrow('503');
    expect(await readdir(dir)).toEqual([]);
  });

  it('carries on without the site when GCAT answers', async () => {
    const { run } = web(status(503), good);
    expect((await run()).status).toBe('updated');
  });
});

describe('telling the owner', () => {
  it('waits until failures have left the data more than two weeks old', () => {
    const failed = (fetchedAt: string) => ({ status: 'failed' as const, reason: 'HTTP 503', fetchedAt });
    expect(isOverdue(failed('2026-12-14T12:00:00Z'), now())).toBe(false);
    expect(isOverdue(failed('2026-12-14T11:59:00Z'), now())).toBe(true);
  });

  it('does not wait when there has never been a live copy', () => {
    expect(isOverdue({ status: 'failed', reason: 'HTTP 503', fetchedAt: null }, now())).toBe(true);
  });

  it('does not count data that GCAT itself has not changed', () => {
    expect(isOverdue({ status: 'kept', reason: 'no change' }, now())).toBe(false);
  });
});
