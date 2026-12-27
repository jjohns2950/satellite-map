// What the two sources besides CelesTrak have in common. Each has one file on the site, public/data/<name>.json,
// which is replaced when the source has something new. If the source fails, the last good copy stays, so that
// no source can hold back another.
import { appendFile, copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DATA_DIR = join(ROOT, 'public/data');
const OVERDUE_MS = 14 * 24 * 3_600_000;

/**
 * @typedef {{ status: 'updated', count: number } | { status: 'kept', reason: string }
 *   | { status: 'failed', reason: string, fetchedAt: string | null }} Outcome
 * @typedef {{ siteUrl: string, fetchImpl?: typeof fetch, outDir?: string, now?: () => Date }} Options
 */

/**
 * @template {{ fetchedAt: string }} File
 * @typedef {{
 *   name: string,
 *   check: (value: unknown) => { ok: true, count: number } | { ok: false, reason: string },
 *   download: (live: File | null, fetchedAt: string) => Promise<File | null>,
 *   minAgeMs?: number,
 *   hasSeed?: boolean,
 * }} Source
 * `download` gives null if nothing has changed since the live copy. It is not called while the live copy is
 * younger than `minAgeMs`.
 */

/** Includes the cause, because fetch only says "fetch failed" when it cannot connect. */
export function messageOf(/** @type {unknown} */ error) {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message;
}

/**
 * Writes the source's file: a new one, the live site's, or the seed's if there is neither. Throws only if
 * neither the source nor the live site can be read, because publishing then would lose the live copy.
 * @template {{ fetchedAt: string }} File
 * @param {Source<File>} source
 * @param {Options} options
 * @returns {Promise<Outcome>}
 */
export async function updateSource(
  { name, check, download, minAgeMs = 0, hasSeed = false },
  { siteUrl, fetchImpl = fetch, outDir = DATA_DIR, now = () => new Date() },
) {
  /** @type {File | null} */
  let live = null;
  let siteError = '';
  try {
    const url = `${siteUrl.replace(/\/$/, '')}/data/${name}.json?t=${Date.now()}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    if (response.ok) {
      const value = await response.json().catch(() => null);
      if (check(value).ok) live = value;
    } else if (response.status !== 404) {
      siteError = `HTTP ${response.status}`;
    }
  } catch (error) {
    siteError = messageOf(error);
  }

  const write = async (/** @type {File} */ file) => {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, `${name}.json`), `${JSON.stringify(file)}\n`);
  };

  if (live && now().getTime() - Date.parse(live.fetchedAt) < minAgeMs) {
    await write(live);
    return { status: 'kept', reason: 'it is recent enough' };
  }
  try {
    const file = await download(live, now().toISOString());
    if (live && !file) {
      await write(live);
      return { status: 'kept', reason: 'the source has not changed' };
    }
    const result = check(file);
    if (!file || !result.ok) throw new Error(result.ok ? 'nothing to publish' : result.reason);
    await write(file);
    return { status: 'updated', count: result.count };
  } catch (error) {
    const reason = messageOf(error);
    if (live) {
      await write(live);
    } else if (siteError) {
      throw new Error(`no copy to publish: the source failed (${reason}) and so did the live site (${siteError})`);
    } else if (hasSeed) {
      await mkdir(outDir, { recursive: true });
      await copyFile(join(ROOT, `seed/${name}.json`), join(outDir, `${name}.json`));
    }
    return { status: 'failed', reason, fetchedAt: live?.fetchedAt ?? null };
  }
}

/** Whether a source has failed for so long that the owner should hear of it. A short outage does no harm. */
export function isOverdue(/** @type {Outcome} */ outcome, now = new Date(), limitMs = OVERDUE_MS) {
  return outcome.status === 'failed' && !(now.getTime() - Date.parse(outcome.fetchedAt ?? '') <= limitMs);
}

/**
 * Runs an update if its script was started from the command line, and reports to the workflow.
 * @param {string} scriptUrl
 * @param {string} title
 * @param {(options: Options) => Promise<Outcome>} update
 */
export async function runFromCommandLine(scriptUrl, title, update) {
  if (!process.argv[1] || scriptUrl !== pathToFileURL(process.argv[1]).href) return;
  const siteUrl = process.env.SITE_URL;
  if (!siteUrl) throw new Error('SITE_URL is not set');
  const outcome = await update({ siteUrl });
  const overdue = isOverdue(outcome);
  if (outcome.status === 'updated') console.log(`${title}: updated, ${outcome.count} objects`);
  else if (outcome.status === 'kept') console.log(`${title}: kept the live copy, as ${outcome.reason}`);
  else console.log(`::${overdue ? 'error' : 'warning'} title=${title} not updated::${outcome.reason}. The last good copy stays.`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `status=${outcome.status}\noverdue=${overdue}\n`);
  }
}
