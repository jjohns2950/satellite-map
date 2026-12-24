import type { Omm } from './omm.ts';

/** What the page needs to know about every satellite. Index i is the same satellite in all arrays. */
export interface Catalog {
  names: string[];
  ids: Int32Array;
  classes: Uint8Array;
  /** Launch IDs such as 2022-053, or null where the launch is unknown. */
  launches: (string | null)[];
}

export type ToWorker =
  | { type: 'load'; url: string; key: string }
  | { type: 'propagate'; gen: number; time: number; buffer?: ArrayBuffer }
  | { type: 'detail'; id: number };

export type FromWorker =
  | { type: 'loaded'; key: string; catalog: Catalog }
  | { type: 'load-error'; key: string; message: string }
  | { type: 'frame'; gen: number; time: number; positions: Float32Array<ArrayBuffer>; counts: number[]; dropped: number }
  | { type: 'detail'; id: number; omm: Omm | null };
