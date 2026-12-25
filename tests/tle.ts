/** Made-up orbits in the TLE format, for tests. No real observer's data is kept in this repository. */
export interface FakeTle {
  name?: string;
  /** Catalog number as printed, such as 39462 or A0658. */
  id: string;
  designator?: string;
  /** Two-digit year and day of the year. */
  epoch?: string;
  motion?: string;
  inclination?: string;
  eccentricity?: string;
  drag?: string;
}

const sum = (line: string) => [...line].reduce((n, c) => n + (c === '-' ? 1 : Number(c) || 0), 0) % 10;

export function fakeTle(t: FakeTle): string {
  const { name = 'Test', id, designator = '20001A', epoch = '26350.50000000', motion = '15.00000000' } = t;
  const one = `1 ${id}U ${designator.padEnd(8)} ${epoch} 0.00001000  00000-0 ${(t.drag ?? '12345-4').padStart(8)} 0    0`;
  const two = `2 ${id} ${(t.inclination ?? '70.0000').padStart(8)} 112.7528 ${t.eccentricity ?? '0012000'} 119.9676 240.0323 ${motion.padStart(11)}    0`;
  return `${name}\r\n${one}${sum(one)}\r\n${two}${sum(two)}\r\n`;
}
