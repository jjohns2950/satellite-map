// Puts what GCAT says about each satellite in public/data/identity.json: a new copy at most once a day, and
// otherwise the live site's. If GCAT fails, the last good copy stays, so orbits can still be published.
import { appendFile, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { USER_AGENT } from './fetch-data.mjs';
import { buildIdentity, checkIdentity } from './identity.mjs';

export const GCAT_URL = 'https://planet4589.org/space/gcat/tsv/';
/** The first one is asked for on its own: if it has not changed, neither have the others. */
const TABLES = /** @type {const} */ ({
  satcat: 'cat/satcat.tsv',
  satcat100k: 'cat/satcat100k.tsv',
  psatcat: 'cat/psatcat.tsv',
  psatcat100k: 'cat/psatcat100k.tsv',
  orgs: 'tables/orgs.tsv',
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOUR = 3_600_000;
/** The tables come to 26 MB, so once a day is enough. A little under 24 h, as runs do not start on time. */
const MIN_AGE_MS = 22 * HOUR;
const OVERDUE_MS = 14 * 24 * HOUR;

/**
 * @typedef {import('./identity.mjs').IdentityFile} IdentityFile
 * @typedef {{ status: 'updated', count: number } | { status: 'kept', reason: string }
 *   | { status: 'failed', reason: string, fetchedAt: string | null }} IdentityOutcome
 */

const messageOf = (/** @type {unknown} */ error) => (error instanceof Error ? error.message : String(error));

/**
 * Writes identity.json, whatever happens to GCAT. Throws only if neither GCAT nor the live site can be
 * read: publishing then would lose the live copy.
 * @param {{ siteUrl: string, fetchImpl?: typeof fetch, outDir?: string, now?: () => Date }} options
 * @returns {Promise<IdentityOutcome>}
 */
export async function updateIdentity({
  siteUrl,
  fetchImpl = fetch,
  outDir = join(ROOT, 'public/data'),
  now = () => new Date(),
}) {
  /** @type {IdentityFile | null} */
  let live = null;
  let siteError = '';
  try {
    const url = `${siteUrl.replace(/\/$/, '')}/data/identity.json?t=${Date.now()}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    if (response.ok) {
      const value = await response.json().catch(() => null);
      if (checkIdentity(value).ok) live = value;
    } else if (response.status !== 404) {
      siteError = `HTTP ${response.status}`;
    }
  } catch (error) {
    siteError = messageOf(error);
  }

  const write = async (/** @type {IdentityFile} */ file) => {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'identity.json'), `${JSON.stringify(file)}\n`);
  };

  if (live && now().getTime() - Date.parse(live.fetchedAt) < MIN_AGE_MS) {
    await write(live);
    return { status: 'kept', reason: 'downloaded less than a day ago' };
  }

  try {
    const file = await download(fetchImpl, live?.etag ?? null, now().toISOString());
    if (live && !file) {
      await write(live);
      return { status: 'kept', reason: 'GCAT has not changed' };
    }
    const check = checkIdentity(file);
    if (!file || !check.ok) throw new Error(check.ok ? 'nothing to publish' : check.reason);
    await write(file);
    return { status: 'updated', count: check.count };
  } catch (error) {
    const reason = messageOf(error);
    if (live) {
      await write(live);
    } else if (siteError) {
      throw new Error(`no copy to publish: GCAT failed (${reason}) and so did the live site (${siteError})`);
    } else {
      await mkdir(outDir, { recursive: true });
      await copyFile(join(ROOT, 'seed/identity.json'), join(outDir, 'identity.json'));
    }
    return { status: 'failed', reason, fetchedAt: live?.fetchedAt ?? null };
  }
}

/**
 * Null if GCAT has not changed since the copy with this ETag.
 * @param {typeof fetch} fetchImpl
 * @param {string | null} etag
 * @param {string} fetchedAt
 */
async function download(fetchImpl, etag, fetchedAt) {
  const get = async (/** @type {keyof typeof TABLES} */ name, /** @type {Record<string, string>} */ headers = {}) => {
    const response = await fetchImpl(GCAT_URL + TABLES[name], {
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok && response.status !== 304) throw new Error(`${name}: HTTP ${response.status}`);
    return response;
  };
  const first = await get('satcat', etag ? { 'If-None-Match': etag } : {});
  if (first.status === 304) return null;
  const tables = {
    satcat: await first.text(),
    satcat100k: await (await get('satcat100k')).text(),
    psatcat: await (await get('psatcat')).text(),
    psatcat100k: await (await get('psatcat100k')).text(),
    orgs: await (await get('orgs')).text(),
  };
  return buildIdentity(tables, { fetchedAt, etag: first.headers.get('etag') });
}

/** Whether GCAT has failed for so long that the owner should hear of it. A short outage does no harm. */
export function isOverdue(/** @type {IdentityOutcome} */ outcome, now = new Date()) {
  return outcome.status === 'failed' && !(now.getTime() - Date.parse(outcome.fetchedAt ?? '') <= OVERDUE_MS);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const siteUrl = process.env.SITE_URL;
  if (!siteUrl) throw new Error('SITE_URL is not set');
  const outcome = await updateIdentity({ siteUrl });
  const overdue = isOverdue(outcome);
  if (outcome.status === 'updated') console.log(`Updated: ${outcome.count} objects`);
  else if (outcome.status === 'kept') console.log(`Kept the live copy: ${outcome.reason}`);
  else console.log(`::${overdue ? 'error' : 'warning'} title=GCAT update failed::${outcome.reason}. The last good copy is used.`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `status=${outcome.status}\noverdue=${overdue}\n`);
  }
}
