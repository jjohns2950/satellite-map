import { describe, expect, it } from 'vitest';
import { PositionFeed, search } from '../src/feed.ts';
import { ageText, dataAge } from '../src/format.ts';
import type { ToWorker } from '../src/protocol.ts';

describe('position feed', () => {
  const setup = () => {
    const sent: Extract<ToWorker, { type: 'propagate' }>[] = [];
    const feed = new PositionFeed((m) => m.type === 'propagate' && sent.push(m));
    const answer = () => {
      for (const m of sent.splice(0)) {
        feed.receive({ type: 'frame', gen: m.gen, time: m.time, positions: new Float32Array(3), counts: [], dropped: 0 });
      }
    };
    return { sent, feed, answer };
  };

  it('asks for one propagation per real second at any speed', () => {
    for (const speed of [1, 10, 60]) {
      const { sent, feed, answer } = setup();
      feed.restart(0, speed);
      answer();
      let requests = 0;
      for (let real = 0; real <= 20_000; real += 16) {
        const now = real * speed;
        const at = feed.at(now)!;
        expect(at.a.time).toBeLessThanOrEqual(now);
        expect(at.b.time).toBeGreaterThanOrEqual(now);
        requests += sent.length;
        answer();
      }
      expect(requests).toBe(20);
    }
  });

  it('ignores answers to requests made before a restart', () => {
    const { sent, feed } = setup();
    feed.restart(0, 1);
    const old = sent.splice(0);
    feed.restart(500_000, 1);
    feed.receive({ type: 'frame', gen: old[0].gen, time: 0, positions: new Float32Array(3), counts: [], dropped: 0 });
    expect(feed.at(500_000)).toBeNull();
  });

  it('starts over after a long sleep instead of catching up', () => {
    const { sent, feed, answer } = setup();
    feed.restart(0, 1);
    answer();
    feed.at(3_600_000);
    expect(sent.length).toBeLessThanOrEqual(3);
    answer();
    expect(feed.at(3_600_000)!.a.time).toBe(3_600_000);
  });
});

describe('search', () => {
  const catalog = {
    names: ['STARLINK-1008', 'SWISSCUBE', 'ISS (ZARYA)', 'STARLINK-10080', 'X 25544'],
    ids: Int32Array.from([44714, 35932, 25544, 101752, 7]),
    classes: new Uint8Array(5),
    launches: new Array(5).fill(null),
    parts: [{ station: 25544, id: 49044, name: 'ISS (NAUKA)', year: 2021 }],
  };
  const names = (q: string) => search(catalog, q).map((h) => h.name);

  it('finds by name, whole words first', () => {
    expect(names('iss')).toEqual(['ISS (ZARYA)', 'ISS (NAUKA)', 'SWISSCUBE']);
    expect(names('starlink 1008')).toEqual(['STARLINK-1008', 'STARLINK-10080']);
  });

  it('finds by NORAD ID, including six digits', () => {
    expect(names('25544')[0]).toBe('ISS (ZARYA)');
    expect(names('101752')).toEqual(['STARLINK-10080']);
  });

  it('finds what is attached to a station by name or NORAD ID, and opens the station', () => {
    const nauka = { name: 'ISS (NAUKA)', id: 49044, opens: 25544 };
    expect(search(catalog, 'nauka')).toEqual([nauka]);
    expect(search(catalog, '49044')).toEqual([nauka]);
    expect(search(catalog, 'zarya')).toEqual([{ name: 'ISS (ZARYA)', id: 25544, opens: 25544 }]);
  });

  it('returns nothing for blank or unknown text', () => {
    expect(names('  ')).toEqual([]);
    expect(names('zzz')).toEqual([]);
  });
});

describe('data age', () => {
  const H = 3_600_000;
  it('warns only past 24 hours', () => {
    expect(dataAge(3 * H)).toEqual({ text: 'Data 3 h old', stale: false });
    expect(dataAge(24 * H).stale).toBe(false);
    expect(dataAge(24 * H + 1).stale).toBe(true);
    expect(dataAge(30 * H).text).toContain('Warning');
  });
  it('picks a readable unit', () => {
    expect([ageText(59 * 60_000), ageText(47 * H), ageText(49 * H), ageText(-2 * H)]).toEqual([
      '59 min', '47 h', '2 days', '2 h ahead',
    ]);
  });
});
