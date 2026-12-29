import { describe, it, expect } from 'vitest';
import {
  comfortInstrument,
  pressureInstrument,
  PRESSURE_BOX,
  uvInstrument,
  windInstrument,
} from './todayInstruments';

describe('windInstrument', () => {
  it('nennt Stärke und Herkunft in Worten', () => {
    const wind = windInstrument(6.4, 67.5, 9);
    expect(wind).toEqual({ speed: 6, bearing: 67.5, title: 'Leichte Brise', detail: 'aus Ostnordost' });
    expect(windInstrument(15, 270, null).detail).toBe('aus West');
    expect(windInstrument(15, 359, null).detail).toBe('aus Nord');
  });

  it('nennt Böen erst, wenn sie deutlich über dem Wind liegen', () => {
    expect(windInstrument(20, 180, 29).detail).toBe('aus Süd');
    expect(windInstrument(20, 180, 34).detail).toBe('aus Süd, Böen 34 km/h');
  });

  it('zeigt bei Windstille keine Richtung', () => {
    const calm = windInstrument(1, 120, null);
    expect(calm.bearing).toBeNull();
    expect(calm.title).toBe('Fast windstill');
    expect(calm.detail).toBe('');
  });

  it('kommt ohne Richtung aus und hält sie zwischen 0 und 360', () => {
    expect(windInstrument(12, null, null).bearing).toBeNull();
    expect(windInstrument(12, -90, null).bearing).toBe(270);
    expect(windInstrument(12, 450, null).detail).toBe('aus Ost');
  });
});

describe('uvInstrument', () => {
  it('stuft ein wie die Stufen des UV-Index und rät zum Schutz', () => {
    expect(uvInstrument(2)).toMatchObject({ value: 2, step: 0, title: 'Niedrig', detail: 'Kein Schutz nötig' });
    expect(uvInstrument(4)).toMatchObject({ step: 1, title: 'Mäßig', detail: 'Mittags Sonnenschutz' });
    expect(uvInstrument(7)).toMatchObject({ step: 2, title: 'Hoch', detail: 'Sonnenschutz wichtig' });
    expect(uvInstrument(9)).toMatchObject({ step: 3, title: 'Sehr hoch' });
    expect(uvInstrument(12)).toMatchObject({ step: 4, title: 'Extrem' });
  });

  it('führt den Zeiger über fünf gleich breite Stufen', () => {
    expect(uvInstrument(0).needle).toBe(0);
    expect(uvInstrument(3).needle).toBeCloseTo(0.2, 5);
    expect(uvInstrument(4.5).needle).toBeCloseTo(0.3, 5);
    expect(uvInstrument(8).needle).toBeCloseTo(0.6, 5);
    expect(uvInstrument(11).needle).toBeCloseTo(0.8, 5);
    expect(uvInstrument(20).needle).toBe(1);
    expect(uvInstrument(-1).needle).toBe(0);
  });
});

describe('comfortInstrument', () => {
  it('urteilt nach dem Taupunkt, nicht nach der Prozentzahl', () => {
    expect(comfortInstrument(88, 4)).toMatchObject({ humidity: 88, title: 'Kühl und klamm', detail: 'Taupunkt 4°' });
    expect(comfortInstrument(88, 22).title).toBe('Drückend schwül');
    expect(comfortInstrument(70, 17).title).toBe('Schwül');
    expect(comfortInstrument(55, 12).title).toBe('Angenehm');
    expect(comfortInstrument(60, 5).title).toBe('Frisch');
    expect(comfortInstrument(30, 2).title).toBe('Trockene Luft');
  });

  it('setzt die Marke in drei gleich breite Zonen', () => {
    expect(comfortInstrument(50, -10).marker).toBe(0);
    expect(comfortInstrument(50, 0).marker).toBeCloseTo(1 / 6, 5);
    expect(comfortInstrument(50, 10).marker).toBeCloseTo(1 / 3, 5);
    expect(comfortInstrument(50, 13).marker).toBeCloseTo(0.5, 5);
    expect(comfortInstrument(50, 16).marker).toBeCloseTo(2 / 3, 5);
    expect(comfortInstrument(50, 30).marker).toBe(1);
    expect(comfortInstrument(50, -25).marker).toBe(0);
  });

  it('bleibt ohne Taupunkt bei der Prozentzahl', () => {
    expect(comfortInstrument(85, null)).toEqual({ humidity: 85, marker: null, title: 'Feuchte Luft', detail: '' });
    expect(comfortInstrument(35, null).title).toBe('Trockene Luft');
    expect(comfortInstrument(60, null).title).toBe('Angenehm');
  });
});

describe('pressureInstrument', () => {
  /** Hourly values with a steady change per hour, "now" is index 6. */
  const series = (perHour: number, length = 13) =>
    Float32Array.from({ length }, (_, i) => 1010 + (i - 6) * perHour);

  it('liest die Tendenz aus den nächsten sechs Stunden', () => {
    expect(pressureInstrument(series(-0.4), 6, 1010)).toMatchObject({
      value: 1010,
      trend: 'falling',
      title: '1010 hPa, fällt',
      detail: 'Es wird wechselhafter',
    });
    expect(pressureInstrument(series(-0.8), 6, 1010)?.trend).toBe('falling-fast');
    expect(pressureInstrument(series(0.1), 6, 1010)?.trend).toBe('steady');
    expect(pressureInstrument(series(0.3), 6, 1010)?.title).toBe('1010 hPa, steigt');
    expect(pressureInstrument(series(0.8), 6, 1010)?.detail).toBe('Es beruhigt sich deutlich');
  });

  it('nimmt ohne Vorhersage die letzten Stunden', () => {
    const onlyPast = series(0.5, 7);
    expect(pressureInstrument(onlyPast, 6, 1010)?.trend).toBe('rising');
    expect(pressureInstrument(onlyPast, 6, 1010)?.future).toBe('');
  });

  it('zeichnet den Verlauf durch den Punkt jetzt, fallend nach unten', () => {
    const p = pressureInstrument(series(-0.5), 6, 1010)!;
    expect(p.now.x).toBe(PRESSURE_BOX.width / 2);
    expect(p.past.startsWith(`M${PRESSURE_BOX.padX},`)).toBe(true);
    expect(p.past.endsWith(`${p.now.x},${p.now.y}`)).toBe(true);
    expect(p.future.startsWith(`M${p.now.x},${p.now.y}`)).toBe(true);
    // The first point lies above "now", the last below
    const firstY = Number(p.past.split(/[MC,]/)[2]);
    const lastY = Number(p.future.split(',').pop());
    expect(firstY).toBeLessThan(p.now.y);
    expect(lastY).toBeGreaterThan(p.now.y);
  });

  it('lässt fast gleichbleibenden Druck flach', () => {
    const p = pressureInstrument(series(0.05), 6, 1010)!;
    const firstY = Number(p.past.split(/[MC,]/)[2]);
    const lastY = Number(p.future.split(',').pop());
    expect(Math.abs(firstY - lastY)).toBeLessThan(10);
  });

  it('kommt mit Lücken und fehlenden Daten zurecht', () => {
    expect(pressureInstrument(null, 0, null)).toBeNull();
    expect(pressureInstrument(null, 0, 1008)).toMatchObject({ value: 1008, trend: 'steady', past: '', future: '' });
    const gaps = series(-0.5);
    gaps[8] = NaN;
    expect(pressureInstrument(gaps, 6, null)?.title).toBe('1010 hPa, fällt');
  });
});
