// Puts orbits from hobbyist observers in public/data/hobbyist.json. See update-source.mjs.
import { strFromU8, unzipSync } from 'fflate';
import { USER_AGENT } from './fetch-data.mjs';
import { buildHobbyist, checkHobbyist } from './hobbyist.mjs';
import { runFromCommandLine, updateSource } from './update-source.mjs';

export const HOBBYIST_URL = 'https://mmccants.org/tles/';
/** `observed` changes as observations arrive, `daily` once or twice a day. Together they are 26 KB. */
const FILES = /** @type {const} */ ({ observed: 'classfd', daily: 'inttles' });

export async function updateHobbyist(/** @type {import('./update-source.mjs').Options} */ options) {
  const { fetchImpl = fetch } = options;
  /** Null if the file is still the one with this ETag. */
  const get = async (/** @type {string} */ name, /** @type {string | null} */ etag = null) => {
    const response = await fetchImpl(`${HOBBYIST_URL}${name}.zip`, {
      headers: { 'User-Agent': USER_AGENT, ...(etag && { 'If-None-Match': etag }) },
      signal: AbortSignal.timeout(60_000),
    });
    if (etag && response.status === 304) return null;
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const text = Object.entries(unzipSync(new Uint8Array(await response.arrayBuffer())))
      .filter(([path]) => /\.tle$/i.test(path))
      .map(([, bytes]) => strFromU8(bytes, true)) // the files are not in UTF-8
      .join('\n');
    return { text, etag: response.headers.get('etag') };
  };
  return updateSource(
    {
      name: 'hobbyist',
      check: checkHobbyist,
      download: async (/** @type {import('./hobbyist.mjs').HobbyistFile | null} */ live, fetchedAt) => {
        const newObserved = await get(FILES.observed, live?.etags.observed);
        const newDaily = await get(FILES.daily, live?.etags.daily);
        if (!newObserved && !newDaily) return null;
        const observed = newObserved ?? (await get(FILES.observed));
        const daily = newDaily ?? (await get(FILES.daily));
        if (!observed || !daily) throw new Error('nothing was sent');
        const etags = { observed: observed.etag, daily: daily.etag };
        return buildHobbyist(observed.text, daily.text, { fetchedAt, etags });
      },
    },
    options,
  );
}

await runFromCommandLine(import.meta.url, 'Hobbyist orbits', updateHobbyist);
