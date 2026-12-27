import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exitCodeFor, fetchData, liveDataTime, SOURCE_URL, USER_AGENT } from '../scripts/fetch-data.mjs';
import { REQUIRED_COLUMNS } from '../scripts/omm-check.mjs';
import { prepareLocal, reuseData } from '../scripts/reuse-data.mjs';
import { seedMeta, seedText } from './helpers.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'satmap-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const mock = (status: number, body: string) => vi.fn(async () => new Response(body, { status }));
const rows = (n: number, columns = REQUIRED_COLUMNS) =>
  [columns.join(','), ...Array.from({ length: n }, (_, i) => columns.map(() => i).join(','))].join('\r\n');

describe('fetching from CelesTrak', () => {
  it('saves a valid download with one identified request', async () => {
    const fetchImpl = mock(200, seedText);
    const now = () => new Date('2026-12-24T04:17:00Z');
    const outcome = await fetchData({ fetchImpl, outDir: dir, now });
    expect(outcome).toEqual({ status: 'updated', rowCount: seedMeta.rowCount, fetchedAt: '2026-12-24T04:17:00.000Z' });
    expect(await readFile(join(dir, 'active.csv'), 'utf8')).toBe(seedText);
    expect(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))).toEqual({
      fetchedAt: '2026-12-24T04:17:00.000Z',
      rowCount: seedMeta.rowCount,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SOURCE_URL);
    expect((init.headers as Record<string, string>)['User-Agent']).toBe(USER_AGENT);
    expect(USER_AGENT).toContain('https://github.com/');
  });

  it('accepts exactly 10,000 rows', async () => {
    expect((await fetchData({ fetchImpl: mock(200, rows(10_000)), outDir: dir })).status).toBe('updated');
  });

  it('treats a "not updated" 403 as a clean skip', async () => {
    const fetchImpl = mock(
      403,
      'GP data has not updated since your last successful\ndownload of GROUP=active at 2026-12-24 02:42:04 UTC.\nData is updated once every 2 hours.',
    );
    const outcome = await fetchData({ fetchImpl, outDir: dir });
    expect(outcome.status).toBe('skipped');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await readdir(dir)).toEqual([]);
  });

  it.each([
    ['a 403 for another reason', mock(403, 'Forbidden: your IP has been blocked')],
    ['a 301 redirect', mock(301, '')],
    ['a 404', mock(404, 'not found')],
    ['a 429', mock(429, 'slow down')],
    ['a 500', mock(500, 'has not updated')],
    ['a 503', mock(503, '')],
    ['too few rows', mock(200, rows(9_999))],
    ['a missing column', mock(200, rows(10_000, REQUIRED_COLUMNS.filter((c) => c !== 'EPOCH')))],
    ['an HTML error page sent as 200', mock(200, '<html>Invalid query</html>')],
    ['a network error', vi.fn(async () => Promise.reject(new TypeError('fetch failed')))],
  ])('fails on %s, without retrying or writing files', async (_name, fetchImpl) => {
    const outcome = await fetchData({ fetchImpl: fetchImpl as unknown as typeof fetch, outDir: dir });
    expect(outcome.status).toBe('failed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await readdir(dir)).toEqual([]);
  });

  it('leaves existing data alone when a download fails', async () => {
    await writeFile(join(dir, 'active.csv'), 'old');
    await fetchData({ fetchImpl: mock(500, ''), outDir: dir });
    expect(await readFile(join(dir, 'active.csv'), 'utf8')).toBe('old');
  });
});

describe('telling the owner that CelesTrak failed', () => {
  const failed = { status: 'failed', reason: 'HTTP 503' } as const;
  const now = new Date('2026-12-27T12:00:00Z');
  const siteUrl = 'https://example.test/satellite-map/';

  it('waits until the live data is more than 24 hours old', () => {
    expect(exitCodeFor(failed, '2026-12-26T12:00:00Z', now)).toBe(0);
    expect(exitCodeFor(failed, '2026-12-26T11:59:00Z', now)).toBe(1);
  });

  it('does not wait when the age of the live data is unknown', () => {
    expect(exitCodeFor(failed, null, now)).toBe(1);
    expect(exitCodeFor(failed, 'soon', now)).toBe(1);
  });

  it('never happens without a failure, however old the data', () => {
    expect(exitCodeFor({ status: 'skipped', reason: 'no newer data' }, '2026-12-01T00:00:00Z', now)).toBe(0);
    expect(exitCodeFor({ status: 'updated', rowCount: 17_000, fetchedAt: '' }, null, now)).toBe(0);
  });

  it('goes by the time on the live site', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ fetchedAt: '2026-12-26T23:39:29.245Z', rowCount: 17_001 }));
    expect(await liveDataTime({ siteUrl, fetchImpl: fetchImpl as unknown as typeof fetch })).toBe('2026-12-26T23:39:29.245Z');
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toMatch(/^https:\/\/example\.test\/satellite-map\/data\/meta\.json\?/);
  });

  it.each([
    ['is down', async () => new Response('', { status: 503 })],
    ['cannot be reached', async () => Promise.reject(new TypeError('fetch failed'))],
    ['sends something else', async () => new Response('<html></html>')],
    ['gives no time', async () => Response.json({ rowCount: 1 })],
  ])('knows no time if the site %s', async (_name, fetchImpl) => {
    expect(await liveDataTime({ siteUrl, fetchImpl: fetchImpl as unknown as typeof fetch })).toBeNull();
  });

  it('says why a connection failed, which "fetch failed" does not', async () => {
    const cause = new Error('Connect Timeout Error (attempted address: celestrak.org:443, timeout: 10000ms)');
    const fetchImpl = async () => Promise.reject(new TypeError('fetch failed', { cause }));
    expect(await fetchData({ fetchImpl, outDir: dir })).toEqual({
      status: 'failed',
      reason: `request error: fetch failed: ${cause.message}`,
    });
  });
});

describe('reusing data on a push', () => {
  const siteUrl = 'https://example.test/satellite-map/';
  const site = (meta: Response, csv?: Response) =>
    vi.fn(async (url: string | URL | Request) => (String(url).includes('meta.json') ? meta : csv!));

  it('uses the live data and never contacts CelesTrak', async () => {
    const meta = { fetchedAt: '2026-12-24T04:17:00.000Z', rowCount: seedMeta.rowCount };
    const fetchImpl = site(Response.json(meta), new Response(seedText));
    expect(await reuseData({ siteUrl, fetchImpl: fetchImpl as unknown as typeof fetch, outDir: dir })).toBe('live');
    expect(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))).toEqual(meta);
    for (const [url] of fetchImpl.mock.calls) expect(String(url)).toContain('https://example.test/satellite-map/data/');
  });

  it('uses the seed when the site does not exist yet', async () => {
    const fetchImpl = site(new Response('', { status: 404 }));
    expect(await reuseData({ siteUrl, fetchImpl: fetchImpl as unknown as typeof fetch, outDir: dir })).toBe('seed');
    expect(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))).toEqual(seedMeta);
  });

  it('stops rather than replacing live data with the seed when the site is unreachable', async () => {
    const fetchImpl = site(new Response('', { status: 503 }));
    await expect(reuseData({ siteUrl, fetchImpl: fetchImpl as unknown as typeof fetch, outDir: dir })).rejects.toThrow('503');
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('local builds', () => {
  const seedOf = (name: string) => readFile(new URL(`../seed/${name}`, import.meta.url), 'utf8');

  it('start from the seed', async () => {
    await prepareLocal(dir);
    for (const name of ['active.csv', 'meta.json', 'identity.json']) {
      expect(await readFile(join(dir, name), 'utf8')).toBe(await seedOf(name));
    }
  });

  it('keep what is already there and add only what is missing', async () => {
    await writeFile(join(dir, 'active.csv'), 'mine');
    await writeFile(join(dir, 'meta.json'), 'mine');
    await prepareLocal(dir);
    expect(await readFile(join(dir, 'active.csv'), 'utf8')).toBe('mine');
    expect(await readFile(join(dir, 'meta.json'), 'utf8')).toBe('mine');
    expect(await readFile(join(dir, 'identity.json'), 'utf8')).toBe(await seedOf('identity.json'));
    await writeFile(join(dir, 'identity.json'), 'mine');
    await prepareLocal(dir);
    expect(await readFile(join(dir, 'identity.json'), 'utf8')).toBe('mine');
  });
});
