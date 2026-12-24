/**
 * How far a press may stray from where it began and still be a click or tap, in CSS pixels. Fingers
 * roll and slide as they lift, so they get about what phones themselves allow.
 */
const slop = (pointerType: string) => (pointerType === 'mouse' ? 4 : 10);

/** Tells a click or tap from a drag. */
export class Press {
  dragging = false;
  private x = 0;
  private y = 0;
  private slop = 0;

  start(x: number, y: number, pointerType: string) {
    this.x = x;
    this.y = y;
    this.slop = slop(pointerType);
    this.dragging = false;
  }

  /** Once a drag, a press stays one, even if it returns to where it began. */
  move(x: number, y: number) {
    if (Math.hypot(x - this.x, y - this.y) > this.slop) this.dragging = true;
  }
}
