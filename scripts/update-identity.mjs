// Puts what GCAT says about each satellite in public/data/identity.json. See update-source.mjs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { USER_AGENT } from './fetch-data.mjs';
import { buildIdentity, checkIdentity } from './identity.mjs';
import { DATA_DIR, runFromCommandLine, updateSource } from './update-source.mjs';

export const GCAT_URL = 'https://planet4589.org/space/gcat/tsv/';
/** The first one is asked for on its own: if it has not changed, neither have the others. */
const TABLES = /** @type {const} */ ({
  satcat: 'cat/satcat.tsv',
  satcat100k: 'cat/satcat100k.tsv',
  psatcat: 'cat/psatcat.tsv',
  psatcat100k: 'cat/psatcat100k.tsv',
  orgs: 'tables/orgs.tsv',
});

/** The tables come to 26 MB, so once a day is enough. A little under 24 h, as runs do not start on time. */
const MIN_AGE_MS = 22 * 3_600_000;

/** Runs after the hobbyist orbits are in `outDir`, to cover what they list and GCAT has as come down. */
export async function updateIdentity(/** @type {import('./update-source.mjs').Options} */ options) {
  const { fetchImpl = fetch, outDir = DATA_DIR } = options;
  return updateSource(
    {
      name: 'identity',
      check: checkIdentity,
      minAgeMs: MIN_AGE_MS,
      hasSeed: true,
      download: async (/** @type {import('./identity.mjs').IdentityFile | null} */ live, fetchedAt) => {
        const get = async (/** @type {keyof typeof TABLES} */ name, /** @type {Record<string, string>} */ headers = {}) => {
          const response = await fetchImpl(GCAT_URL + TABLES[name], {
            headers: { 'User-Agent': USER_AGENT, ...headers },
            signal: AbortSignal.timeout(120_000),
          });
          if (!response.ok && response.status !== 304) throw new Error(`${name}: HTTP ${response.status}`);
          return response;
        };
        const first = await get('satcat', live?.etag ? { 'If-None-Match': live.etag } : {});
        if (first.status === 304) return null;
        const tables = {
          satcat: await first.text(),
          satcat100k: await (await get('satcat100k')).text(),
          psatcat: await (await get('psatcat')).text(),
          psatcat100k: await (await get('psatcat100k')).text(),
          orgs: await (await get('orgs')).text(),
        };
        const alsoIds = await hobbyistIds(outDir);
        return buildIdentity(tables, { fetchedAt, etag: first.headers.get('etag'), alsoIds });
      },
    },
    options,
  );
}

/** @returns {Promise<number[]>} */
async function hobbyistIds(/** @type {string} */ outDir) {
  try {
    const { objects } = JSON.parse(await readFile(join(outDir, 'hobbyist.json'), 'utf8'));
    return objects.map((/** @type {{ NORAD_CAT_ID: number }} */ o) => o.NORAD_CAT_ID);
  } catch {
    return []; // there are none to show either
  }
}

await runFromCommandLine(import.meta.url, 'GCAT identities', updateIdentity);
