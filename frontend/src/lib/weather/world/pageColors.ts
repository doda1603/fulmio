import { mix, toTriplet, type Rgb } from './palette';
import type { ShowTones } from './shows';

type Deep = readonly [Rgb, Rgb, Rgb];

/** Fine steps during the transition: every change on <html> recalculates the styles of the whole page */
const STEPS = 14;

/**
 * Colors of the weather page as CSS variables on <html>. At the top the tones of the lake apply, further
 * down those of the nature show: `--wx-deep-*` (navigation, sheets) moves from one to the other
 * while scrolling, `--wx-show-*` always stands for the cards below the header.
 */
export class PageColors {
  private lake: Deep | null = null;
  private show: ShowTones | null = null;
  private below = 0;
  private readonly written = new Map<string, string>();

  setSky(top: Rgb, low: Rgb, glow: Rgb, lake: Deep): void {
    this.lake = lake;
    this.write('--wx-sky', toTriplet(top));
    this.write('--wx-sky-low', toTriplet(low));
    this.write('--wx-glow', toTriplet(glow));
    this.writeDeep();
  }

  setShow(tones: ShowTones): void {
    this.show = tones;
    tones.deep.forEach((color, i) => this.write(`--wx-show-${i}`, toTriplet(color)));
    this.write('--wx-floor', `rgb(${toTriplet(tones.floor)})`);
    this.writeDeep();
  }

  /** 0 = at the lake, 1 = in the show */
  setBelow(share: number): void {
    const step = Math.round(share * STEPS) / STEPS;
    if (step === this.below) return;
    this.below = step;
    this.writeDeep();
  }

  private writeDeep(): void {
    const from = this.lake ?? this.show?.deep;
    if (!from) return;
    const to = this.show?.deep ?? from;
    from.forEach((color, i) => this.write(`--wx-deep-${i}`, toTriplet(mix(color, to[i], this.below))));
  }

  private write(name: string, value: string): void {
    if (this.written.get(name) === value) return;
    this.written.set(name, value);
    document.documentElement.style.setProperty(name, value);
  }

  clear(): void {
    for (const name of this.written.keys()) document.documentElement.style.removeProperty(name);
    this.written.clear();
    this.lake = null;
    this.show = null;
    this.below = 0;
  }
}
