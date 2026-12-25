/** The selected satellites, oldest first. A shift-click adds to them; the details show the last. */
export class Picked<T extends { id: number }> {
  private items: readonly T[] = [];

  get all(): readonly T[] {
    return this.items;
  }

  /** The one the details show. */
  get main(): T | null {
    return this.items.at(-1) ?? null;
  }

  has(id: number): boolean {
    return this.items.some((s) => s.id === id);
  }

  /** Puts a satellite in the details, along with the ones already selected or in place of them. */
  add(item: T, keepOthers: boolean) {
    this.items = keepOthers ? [...this.items.filter((s) => s.id !== item.id), item] : [item];
  }

  /** Replaces the data of a satellite that is already selected. */
  update(item: T) {
    this.items = this.items.map((s) => (s.id === item.id ? item : s));
  }

  remove(id: number) {
    this.items = this.items.filter((s) => s.id !== id);
  }

  clear() {
    this.items = [];
  }
}
