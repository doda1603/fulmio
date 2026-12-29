import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, hex, luminance, mix, type Rgb } from './palette';
import { DIM_CAP } from './shows/common';
import { dimmed, mixShowTones, SHOW_IDS, showFor, showLight, showPalette, SHOWS, showText, showTones, type ShowId } from './shows';
import { idleMoment, type WorldMoment, type WorldPlace } from './state';

const FREIBURG: WorldPlace = { latitude: 48, longitude: 7.85 };
const TROMSO: WorldPlace = { latitude: 69.6, longitude: 18.9 };
const SYDNEY: WorldPlace = { latitude: -33.9, longitude: 151.2 };
const JUNE = new Date('2026-06-20T12:00:00Z');
const APRIL = new Date('2026-04-20T12:00:00Z');
const OCTOBER = new Date('2026-10-20T12:00:00Z');
const DECEMBER = new Date('2026-12-20T12:00:00Z');

const pick = (over: Partial<WorldMoment>, place = FREIBURG, time = JUNE) =>
  showFor({ ...idleMoment(time, place), cloud: 0.1, temperature: 20, sunElevation: 40, ...over }, place, time);

describe('showFor', () => {
  it('gibt jedem Wetter sein eigenes Schauspiel', () => {
    expect(pick({ storm: 1, rain: 0.8, cloud: 1 })).toBe('supercell');
    expect(pick({ snow: 0.5, cloud: 1, temperature: -1 })).toBe('iceCave');
    expect(pick({ rain: 0.4, cloud: 1 })).toBe('waterfall');
    expect(pick({ fog: 0.9, cloud: 0.9 })).toBe('mistForest');
    expect(pick({ cloud: 0.9 })).toBe('cloudSea');
    expect(pick({ temperature: 31 })).toBe('dunes');
  });

  it('stellt Sturm über Regen, aber nicht über Gewitter und Schnee', () => {
    expect(pick({ gale: 1, rain: 0.6 })).toBe('lighthouse');
    expect(pick({ gale: 1, storm: 1 })).toBe('supercell');
    expect(pick({ gale: 1, snow: 0.6 })).toBe('iceCave');
  });

  it('folgt bei klarem Himmel der Jahreszeit, auf der Südhalbkugel umgekehrt', () => {
    expect(pick({}, FREIBURG, APRIL)).toBe('tulips');
    expect(pick({}, FREIBURG, JUNE)).toBe('lavender');
    expect(pick({ temperature: 15 }, FREIBURG, OCTOBER)).toBe('goldForest');
    expect(pick({ temperature: 6 }, FREIBURG, DECEMBER)).toBe('goldForest');
    expect(pick({}, SYDNEY, OCTOBER)).toBe('tulips');
    expect(pick({}, SYDNEY, DECEMBER)).toBe('lavender');
    expect(pick({ temperature: -4 }, FREIBURG, DECEMBER)).toBe('halo');
  });

  it('zeigt klare Nächte als Sternspuren, bei Frost und hoch im Norden als Polarlicht', () => {
    expect(pick({ sunElevation: -20 })).toBe('starTrails');
    expect(pick({ sunElevation: -20, temperature: -3 }, FREIBURG, DECEMBER)).toBe('aurora');
    expect(pick({ sunElevation: -12, temperature: 5 }, TROMSO, OCTOBER)).toBe('aurora');
    expect(pick({ sunElevation: -20, cloud: 0.95 })).toBe('cloudSea');
  });

  it('kann jedes Schauspiel erreichen', () => {
    const seen = new Set<ShowId>();
    for (const time of [APRIL, JUNE, OCTOBER, DECEMBER]) {
      for (const sunElevation of [-20, 30]) {
        for (const temperature of [-5, 8, 18, 32]) {
          for (const w of [{}, { cloud: 0.9 }, { fog: 0.9 }, { rain: 0.5 }, { snow: 0.5 }, { storm: 1 }, { gale: 1 }]) {
            seen.add(pick({ sunElevation, temperature, ...w }, FREIBURG, time));
          }
        }
      }
    }
    expect([...seen].sort()).toEqual([...SHOW_IDS].sort());
  });
});

const css = readFileSync(resolve(__dirname, '../../../styles/global.css'), 'utf8');
const gray = (step: number): Rgb => hex(css.match(new RegExp(`--color-gray-${step}: (#[0-9a-f]{6})`))![1]);
const cardShare = Number(css.match(/\.wx-card \{[^}]*--wx-deep-1\) \/ ([\d.]+)\)/)![1]);
const WHITE: Rgb = [1, 1, 1];
const ELEVATIONS = Array.from({ length: 24 }, (_, i) => -20 + i * 3);

/** Tones of all shows at every sun elevation */
const tones = SHOW_IDS.flatMap((id) => ELEVATIONS.map((e) => ({ name: `${id} bei ${e}°`, ...showTones(id, e) })));
/** The brightest and the most colorful that can be behind the text */
const BRIGHT: Rgb[] = [WHITE, [1, 0.9, 0.5], [0.4, 1, 0.6], [0.6, 0.8, 1], [1, 0.4, 0.9]];

describe('Lesbarkeit vor den Schauspielen', () => {
  it('hält jede Farbe hinter Karten und Text unter der Grenze', () => {
    for (const color of BRIGHT) expect(luminance(dimmed(color, [0, 0, 0]))).toBeLessThan(DIM_CAP + 0.01);
    // Dark stays as it is
    const dark: Rgb = [0.05, 0.08, 0.1];
    dimmed(dark, dark).forEach((c, i) => expect(c).toBeCloseTo(dark[i], 2));
  });

  it('trägt Überschriften ohne eigene Karte', () => {
    for (const { name, deep } of tones) {
      for (const color of BRIGHT) {
        const back = dimmed(color, deep[1]);
        expect(contrastRatio(back, WHITE), name).toBeGreaterThanOrEqual(4.5);
        for (const step of [200, 300]) expect(contrastRatio(back, gray(step)), name).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('trägt Text auf den Glaskarten, auch an der hellen Oberkante', () => {
    for (const { name, deep } of tones) {
      for (const color of BRIGHT) {
        const card = mix(mix(dimmed(color, deep[1]), deep[1], cardShare), WHITE, 0.13);
        for (const step of [100, 200, 300]) expect(contrastRatio(card, gray(step)), name).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(card, gray(400)), name).toBeGreaterThanOrEqual(3.5);
      }
    }
  });

  it('trägt die Bildunterschrift im hellen Ausblick und den Text im Footer', () => {
    for (const { name, deep, floor } of tones) {
      expect(contrastRatio(mix(WHITE, deep[2], 0.74), gray(100)), name).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(floor, hex('#b3c4d6')), name).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(floor, hex('#d5e1ee')), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('wird nach unten immer dunkler', () => {
    for (const { name, deep } of tones) {
      expect(luminance(deep[1]), name).toBeLessThan(luminance(deep[0]));
      expect(luminance(deep[2]), name).toBeLessThan(luminance(deep[1]));
    }
  });
});

describe('Licht und Farben', () => {
  it('geht ohne Sprung von der Nacht in den Tag', () => {
    for (let e = -20; e < 50; e += 0.5) {
      const a = showLight(e);
      const b = showLight(e + 0.5);
      expect(Math.abs(a.day - b.day)).toBeLessThan(0.08);
      expect(Math.abs(a.dusk - b.dusk)).toBeLessThan(0.1);
    }
    expect(showLight(-20)).toEqual({ day: 0, dusk: 0, sunUp: 0 });
    expect(showLight(1).dusk).toBeGreaterThan(0.9);
    expect(showLight(40)).toMatchObject({ day: 1, dusk: 0 });
  });

  it('zeigt über dem Wolkenmeer blauen Himmel, auch wenn es unten grau ist', () => {
    const gray1 = { ...idleMoment(JUNE, FREIBURG), sunElevation: 40, cloud: 1 };
    const above = showPalette('cloudSea', gray1).skyTop;
    const below = showPalette('waterfall', gray1).skyTop;
    expect(above[2] - above[0]).toBeGreaterThan(below[2] - below[0] + 0.2);
  });

  it('mischt die Töne beim Überblenden', () => {
    const a = showTones('dunes', 40);
    const b = showTones('iceCave', 40);
    expect(mixShowTones(a, b, 0)).toEqual(a);
    expect(mixShowTones(a, b, 0.5).deep[1][0]).toBeCloseTo((a.deep[1][0] + b.deep[1][0]) / 2);
  });
});

describe('Texte', () => {
  it('spricht nachts nicht von der Sonne über den Wolken', () => {
    expect(showText('cloudSea', 30)).toContain('Sonne');
    expect(showText('cloudSea', -20)).not.toContain('Sonne');
  });

  it('hat zu jedem Schauspiel Titel und Satz', () => {
    for (const id of SHOW_IDS) {
      expect(SHOWS[id].title.length).toBeGreaterThan(3);
      expect(SHOWS[id].text).toMatch(/[.!]$/);
    }
  });
});

describe('Shader', () => {
  const files = readdirSync(resolve(__dirname, 'shows')).filter((f) => f !== 'common.ts');

  it('gibt es für jede Szene, je mit genau einer scene-Funktion', () => {
    expect(files).toHaveLength(new Set(SHOW_IDS.map((id) => SHOWS[id].shader)).size);
    for (const file of files) {
      const source = readFileSync(resolve(__dirname, 'shows', file), 'utf8');
      expect(source.match(/vec3 scene\(vec2 p\) \{/g), file).toHaveLength(1);
    }
  });
});
