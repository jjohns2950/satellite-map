// Downloads the active-satellite list from CelesTrak, once, and never retries.
// CelesTrak allows one download per two-hourly update and blocks IPs that repeat requests.
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkOmmCsv } from './omm-check.mjs';
import { isOverdue, messageOf } from './update-source.mjs';

export const SOURCE_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv';

const REPO = process.env.GITHUB_REPOSITORY ?? 'jjohns2950/satellite-map';
export const USER_AGENT = `satellite-map/1.0 (+https://github.com/${REPO})`;

const DEFAULT_OUT_DIR = fileURLToPath(new URL('../public/data/', import.meta.url));

/**
 * @typedef {{ status: 'updated', rowCount: number, fetchedAt: string }
 *   | { status: 'skipped' | 'failed', reason: string }} FetchOutcome
 */

/**
 * Makes exactly one request and reports what happened. Files are written only for a valid download.
 * @param {{ fetchImpl?: typeof fetch, outDir?: string, now?: () => Date }} [options]
 * @returns {Promise<FetchOutcome>}
 */
export async function fetchData({ fetchImpl = fetch, outDir = DEFAULT_OUT_DIR, now = () => new Date() } = {}) {
  let status;
  let body;
  try {
    const response = await fetchImpl(SOURCE_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/csv, text/plain' },
      redirect: 'manual', // following a redirect would be a second request
      signal: AbortSignal.timeout(120_000),
    });
    status = response.status;
    body = await response.text();
  } catch (error) {
    return { status: 'failed', reason: `request error: ${messageOf(error)}` };
  }

  if (status === 403 && /not\s+(been\s+)?updated/i.test(body)) {
    return { status: 'skipped', reason: 'CelesTrak has no newer data yet' };
  }
  if (status !== 200) {
    return { status: 'failed', reason: `HTTP ${status}: ${body.replace(/\s+/g, ' ').trim().slice(0, 300)}` };
  }

  const check = checkOmmCsv(body);
  if (!check.ok) return { status: 'failed', reason: check.reason };

  const meta = { fetchedAt: now().toISOString(), rowCount: check.rowCount };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'active.csv'), body);
  await writeFile(join(outDir, 'meta.json'), `${JSON.stringify(meta)}\n`);
  return { status: 'updated', ...meta };
}

/** Orbits go out of date faster than the other sources. The page also warns once they are this old. */
const OVERDUE_MS = 24 * 3_600_000;

/**
 * When the orbits on the live site were downloaded, or null if that cannot be found out.
 * @param {{ siteUrl: string, fetchImpl?: typeof fetch }} options
 * @returns {Promise<string | null>}
 */
export async function liveDataTime({ siteUrl, fetchImpl = fetch }) {
  try {
    const url = `${siteUrl.replace(/\/$/, '')}/data/meta.json?t=${Date.now()}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    return response.ok ? ((await response.json()).fetchedAt ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * Exits 1, so that GitHub notifies the owner, only if a failure leaves the live site with old or unknown data.
 * @param {FetchOutcome} outcome
 * @param {string | null} liveTime
 */
export const exitCodeFor = (outcome, liveTime, now = new Date()) =>
  outcome.status === 'failed' && isOverdue({ ...outcome, fetchedAt: liveTime }, now, OVERDUE_MS) ? 1 : 0;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outcome = await fetchData();
  const inActions = Boolean(process.env.GITHUB_ACTIONS);
  const siteUrl = process.env.SITE_URL;
  const liveTime = outcome.status === 'failed' && siteUrl ? await liveDataTime({ siteUrl }) : null;
  process.exitCode = exitCodeFor(outcome, liveTime);
  if (outcome.status === 'updated') {
    console.log(`Updated: ${outcome.rowCount} satellites at ${outcome.fetchedAt}`);
  } else if (outcome.status === 'skipped') {
    console.log(`${inActions ? '::notice title=Refresh skipped::' : 'Skipped: '}${outcome.reason}`);
  } else {
    const level = process.exitCode ? 'error' : 'warning';
    const live = `The live site has data from ${liveTime ?? 'an unknown time'}.`;
    console.error(`${inActions ? `::${level} title=CelesTrak data not updated::` : 'Failed: '}${outcome.reason}. ${live}`);
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `status=${outcome.status}\n`);
}
