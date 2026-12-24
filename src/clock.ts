/** Map time. Follows the system clock directly, so it stays right after the tab or computer sleeps. */
export class SimClock {
  private realBase: number;
  private simBase: number;
  speed = 1;
  private readonly realNow: () => number;

  constructor(realNow: () => number = Date.now) {
    this.realNow = realNow;
    this.realBase = this.simBase = realNow();
  }

  now() {
    return this.simBase + (this.realNow() - this.realBase) * this.speed;
  }

  setSpeed(speed: number) {
    this.simBase = this.now();
    this.realBase = this.realNow();
    this.speed = speed;
  }

  goLive() {
    this.realBase = this.simBase = this.realNow();
    this.speed = 1;
  }

  get isLive() {
    return this.speed === 1 && Math.abs(this.now() - this.realNow()) < 1000;
  }
}
