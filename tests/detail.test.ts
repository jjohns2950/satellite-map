import { describe, expect, it, vi } from 'vitest';
import { DetailStore } from '../src/detail.ts';

const MAP = { land: [[0, 0, 0, 'AACACC']] };
const NAMES = { cities: [['Small', 100, 200, 5, 1], ['Big', 100, 200, 2, 900, 1]] };
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('detail files', () => {
  it('downloads each file once, when it is first wanted', async () => {
    const load = vi.fn(async (url: string) => (url.includes('names') ? NAMES : MAP));
    const store = new DetailStore(load);
    store.want([]);
    expect(load).not.toHaveBeenCalled();
    store.want(['map-2x', 'names-5x']);
    store.want(['map-2x', 'names-5x']);
    await settle();
    store.want(['map-2x', 'names-5x'], 1e9);
    expect(load.mock.calls.map(([url]) => url.match(/(map|names)-\d+x/)![0])).toEqual(['map-2x', 'names-5x']);
    expect(store.version).toBe(2);
    expect(store.names.map((n) => n.text)).toEqual(['Big', 'Small']);
  });

  it('uses the coarser map until the finer one arrives', async () => {
    let arrive = (_: unknown) => {};
    const store = new DetailStore((url) => (url.includes('10x') ? new Promise((r) => (arrive = r)) : Promise.resolve(MAP)));
    const files = ['map-2x', 'map-10x'] as const;
    expect(store.map(files)).toBeNull();
    store.want(files);
    await settle();
    const coarse = store.map(files);
    expect(coarse?.land).toHaveLength(1);
    arrive({ land: [], rivers: [] });
    await settle();
    expect(store.map(files)).not.toBe(coarse);
    expect(store.map(files)?.rivers).toEqual([]);
    expect(store.map(['map-2x'])).toBe(coarse);
  });

  it('keeps the map it has when a file fails, and tries again after 30 seconds', async () => {
    const load = vi.fn(async (_: string): Promise<unknown> => Promise.reject(new Error('offline')));
    const store = new DetailStore(load);
    store.want(['map-2x']);
    await settle();
    expect(store.map(['map-2x'])).toBeNull();
    expect(store.version).toBe(0);
    const soon = performance.now();
    store.want(['map-2x'], soon + 1000);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(MAP);
    store.want(['map-2x'], soon + 31_000);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.map(['map-2x'])).not.toBeNull();
  });

  it('treats a file it cannot read as a failed one', async () => {
    const store = new DetailStore(async () => ({ land: 'not a list' }));
    store.want(['map-2x']);
    await settle();
    expect(store.map(['map-2x'])).toBeNull();
    expect(store.version).toBe(0);
  });
});
