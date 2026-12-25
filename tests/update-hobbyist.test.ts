import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHobbyist, type HobbyistFile } from '../scripts/hobbyist.mjs';
import { HOBBYIST_URL, updateHobbyist } from '../scripts/update-hobbyist.mjs';
import { fakeTle } from './tle.ts';

const siteUrl = 'https://example.test/satellite-map/';
const now = () => new Date('2026-12-28T12:00:00Z');
const many = (n: number, epoch: string) => Array.from({ length: n }, (_, i) => fakeTle({ id: String(20_000 + i), epoch })).join('');
const observed = many(400, '26300.00000000');
const daily = many(5, '26361.00000000');
const live: HobbyistFile = buildHobbyist(observed, daily, {
  fetchedAt: '2026-12-27T12:00:00.000Z',
  etags: { observed: '"o1"', daily: '"d1"' },
});
const zip = (name: string, text: string) => zipSync({ [name]: strToU8(text) }) as Uint8Array<ArrayBuffer>;
const files = { classfd: zip('classfd.tle', observed), inttles: zip('inttles.tle', daily) } as Record<string, BodyInit>;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'satmap-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));
const written = async () => JSON.parse(await readFile(join(dir, 'hobbyist.json'), 'utf8')) as HobbyistFile;

/** Answers for the live site and for the observers' site, which honors If-None-Match. */
function web(site: () => Response, source: (name: string, ifNoneMatch?: string) => Response) {
  const asked: string[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(siteUrl)) return site();
    expect(url.startsWith(HOBBYIST_URL)).toBe(true);
    const name = url.match(/(\w+)\.zip$/)![1];
    asked.push(name);
    return source(name, (init?.headers as Record<string, string>)['If-None-Match']);
  }) as unknown as typeof fetch;
  return { asked, run: () => updateHobbyist({ siteUrl, fetchImpl, outDir: dir, now }) };
}
const status = (code: number) => () => new Response(code === 304 ? null : 'x', { status: code });
const serve = (etags: Record<string, string>) => (name: string, ifNoneMatch?: string) =>
  ifNoneMatch === etags[name] ? status(304)() : new Response(files[name], { headers: { etag: etags[name] } });

describe('updating hobbyist orbits', () => {
  it('keeps the live copy when neither file has changed', async () => {
    const { asked, run } = web(() => Response.json(live), serve({ classfd: '"o1"', inttles: '"d1"' }));
    expect((await run()).status).toBe('kept');
    expect(asked).toEqual(['classfd', 'inttles']);
    expect(await written()).toEqual(live);
  });

  it('downloads both when only the daily one has changed', async () => {
    const { run } = web(() => Response.json(live), serve({ classfd: '"o1"', inttles: '"d2"' }));
    expect(await run()).toEqual({ status: 'updated', count: 400 });
    const file = await written();
    expect(file).toMatchObject({ fetchedAt: now().toISOString(), etags: { observed: '"o1"', daily: '"d2"' } });
    expect(file.objects[0]).toMatchObject({ EPOCH: '2026-12-27T00:00:00.000000', OBSERVED: '2026-10-27T00:00:00.000000' });
    expect(file.objects[399].EPOCH).toBe(file.objects[399].OBSERVED);
  });

  it('downloads both the first time', async () => {
    const { run } = web(status(404), serve({ classfd: '"o1"', inttles: '"d1"' }));
    expect((await run()).status).toBe('updated');
  });

  it.each([
    ['is down', status(503)],
    ['sends a web page', () => new Response('<html>Moved</html>')],
    ['sends a zip without orbits', () => new Response(zip('readme.txt', 'hello'))],
    ['sends too few', () => new Response(zip('classfd.tle', many(20, '26300.00000000')))],
  ])('keeps the live copy when the source %s', async (_name, source) => {
    const { run } = web(() => Response.json(live), source);
    expect((await run()).status).toBe('failed');
    expect(await written()).toEqual(live);
  });

  it('publishes none, and does not stop the run, when the source fails and the site has no copy', async () => {
    const { run } = web(status(404), status(503));
    expect(await run()).toMatchObject({ status: 'failed', reason: 'classfd: HTTP 503' });
    expect(await readdir(dir)).toEqual([]);
  });

  it('stops rather than dropping live data when neither the site nor the source can be reached', async () => {
    await expect(web(status(503), status(503)).run()).rejects.toThrow('503');
  });
});
