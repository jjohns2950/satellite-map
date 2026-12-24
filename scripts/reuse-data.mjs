// Gets data for a build without contacting CelesTrak: the live site's copy, or the seed if there is none.
// With --local, uses whatever is already in public/data, or the seed (for development).
import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkOmmCsv } from './omm-check.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function copySeed(/** @type {string} */ outDir) {
  await mkdir(outDir, { recursive: true });
  for (const name of ['active.csv', 'meta.json']) await copyFile(join(ROOT, 'seed', name), join(outDir, name));
}

/**
 * A 404 means the site has never been deployed, so the seed is right. Any other problem throws:
 * silently falling back to the seed would replace fresh live data with old data.
 * @param {{ siteUrl: string, fetchImpl?: typeof fetch, outDir?: string }} options
 * @returns {Promise<'live' | 'seed'>}
 */
export async function reuseData({ siteUrl, fetchImpl = fetch, outDir = join(ROOT, 'public/data') }) {
  const get = (/** @type {string} */ name) =>
    fetchImpl(`${siteUrl.replace(/\/$/, '')}/data/${name}?t=${Date.now()}`, { signal: AbortSignal.timeout(60_000) });

  const metaResponse = await get('meta.json');
  if (metaResponse.status === 404) {
    await copySeed(outDir);
    return 'seed';
  }
  if (!metaResponse.ok) throw new Error(`live meta.json returned HTTP ${metaResponse.status}`);
  const meta = await metaResponse.json();

  const csvResponse = await get('active.csv');
  if (!csvResponse.ok) throw new Error(`live active.csv returned HTTP ${csvResponse.status}`);
  const csv = await csvResponse.text();
  const check = checkOmmCsv(csv);
  if (!check.ok) throw new Error(`live active.csv is invalid: ${check.reason}`);
  if (Number.isNaN(Date.parse(meta.fetchedAt))) throw new Error('live meta.json has no valid fetchedAt');

  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'active.csv'), csv);
  await writeFile(
    join(outDir, 'meta.json'),
    `${JSON.stringify({ fetchedAt: meta.fetchedAt, rowCount: check.rowCount })}\n`,
  );
  return 'live';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = join(ROOT, 'public/data');
  if (process.argv.includes('--local')) {
    const present = await access(join(outDir, 'active.csv')).then(
      () => true,
      () => false,
    );
    if (!present) await copySeed(outDir);
    console.log(present ? 'Using data already in public/data' : 'Using the seed snapshot');
  } else {
    const siteUrl = process.env.SITE_URL;
    if (!siteUrl) throw new Error('SITE_URL is not set');
    console.log(`Using ${await reuseData({ siteUrl, outDir })} data`);
  }
}
