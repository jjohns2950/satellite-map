import { csvParse } from 'd3-dsv';

/** Columns the map needs to build an orbit from a CelesTrak OMM CSV row. */
export const REQUIRED_COLUMNS = [
  'OBJECT_NAME',
  'OBJECT_ID',
  'EPOCH',
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'NORAD_CAT_ID',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
];

export const MIN_ROWS = 10_000;

/**
 * @param {string} text
 * @returns {{ ok: true, rowCount: number } | { ok: false, reason: string }}
 */
export function checkOmmCsv(text) {
  const rows = csvParse(text);
  const missing = REQUIRED_COLUMNS.filter((c) => !rows.columns.includes(c));
  if (missing.length > 0) return { ok: false, reason: `missing columns: ${missing.join(', ')}` };
  if (rows.length < MIN_ROWS) {
    return { ok: false, reason: `only ${rows.length} rows, expected at least ${MIN_ROWS}` };
  }
  return { ok: true, rowCount: rows.length };
}
