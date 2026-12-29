/** Lightning with random pauses: flickers twice and goes out */
export class Lightning {
  private start = -1;
  private next = 0;
  x = 0;

  constructor(private readonly random: () => number = Math.random) {}

  /** Brightness 0–1; `spread` is the half width within which it may strike */
  at(now: number, active: boolean, spread = 1): number {
    if (!active) {
      this.next = 0;
    } else if (now > this.next) {
      if (this.next) {
        this.start = now;
        this.x = (this.random() * 1.4 - 0.7) * spread;
      }
      this.next = now + 2600 + this.random() * 6500;
    }
    const t = (now - this.start) / 520;
    if (this.start < 0 || t < 0 || t > 1) return 0;
    if (t < 0.12) return t / 0.12;
    if (t < 0.3) return 1 - (t - 0.12) * 4.2;
    if (t < 0.38) return 0.25 + (t - 0.3) * 8;
    return 0.89 * (1 - (t - 0.38) / 0.62) ** 2;
  }
}
