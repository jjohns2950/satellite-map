import type { Omm } from './omm.ts';

/** A module or docked craft of a space station. It has a launch of its own, but no dot. */
export interface Part {
  /** NORAD ID of the station's first module, which stands for the station. */
  station: number;
  id: number;
  name: string;
  /** Launch year, or null where it is unknown. */
  year: number | null;
}

/** What the page needs to know about every satellite. Index i is the same satellite in all arrays. */
export interface Catalog {
  names: string[];
  ids: Int32Array;
  classes: Uint8Array;
  /** Launch IDs such as 2022-053, or null where the launch is unknown. */
  launches: (string | null)[];
  /** What is attached to the space stations, oldest first. None of it is in the other arrays. */
  parts: Part[];
}

export type ToWorker =
  | { type: 'load'; url: string; hobbyistUrl: string; key: string }
  | { type: 'propagate'; gen: number; time: number; buffer?: ArrayBuffer }
  | { type: 'detail'; id: number };

export type FromWorker =
  | { type: 'loaded'; key: string; catalog: Catalog }
  | { type: 'load-error'; key: string; message: string }
  | { type: 'frame'; gen: number; time: number; positions: Float32Array<ArrayBuffer>; counts: number[]; dropped: number }
  | { type: 'detail'; id: number; omm: Omm | null };
