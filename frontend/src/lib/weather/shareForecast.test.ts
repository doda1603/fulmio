import { describe, it, expect } from 'vitest';
import type { ConsensusData, ConsensusDayData } from '../weatherService';
import { buildShareForecast, buildShareForecastText, formatPeriod } from './shareForecast';
import { consensusFor, DAY_KEYS, local, makeData, plain, setHours, setRain } from './__tests__/shareTestData';

const morning = local(0, 10, 30);

describe('buildShareForecast', () => {
  it('beginnt mit heute und nennt Zeitraum und Datei', () => {
    const forecast = buildShareForecast(makeData(), null, 7, morning);
    expect(forecast.layout).toBe('grid');
    expect(forecast.title).toBe('7 Tage');
    expect(forecast.period).toBe('7.–13. Dezember');
    expect(forecast.periodLine).toBe('7 Tage · 7.–13. Dezember');
    expect(forecast.days.map((d) => plain(d.label))).toEqual(['Heute', 'Morgen', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
    expect(forecast.days[2].longLabel).toBe('Mittwoch');
    expect(forecast.days[2].dateLabel).toBe('09.12.');
    expect(forecast.fileName).toBe('wetter-koeln-7-tage.jpg');
    expect(forecast.source).toBe('Aus einem Wettermodell');
  });

  it('wählt das Layout nach dem Zeitraum', () => {
    const data = makeData();
    expect(buildShareForecast(data, null, 3, morning).layout).toBe('detail');
    expect(buildShareForecast(data, null, 14, morning).layout).toBe('list');
    expect(buildShareForecast(data, null, 14, morning).days).toHaveLength(14);
  });

  it('beginnt ab 18 Uhr mit morgen', () => {
    const forecast = buildShareForecast(makeData(), null, 7, local(0, 19));
    expect(plain(forecast.days[0].label)).toBe('Morgen');
    expect(forecast.period).toBe('8.–14. Dezember');
  });

  it('nennt die echte Zahl, wenn die Daten nicht reichen', () => {
    const data = makeData();
    data.daily.temperatureMax!.fill(Number.NaN, 4);
    const forecast = buildShareForecast(data, null, 7, morning);
    expect(forecast.title).toBe('4 Tage');
    expect(forecast.fileName).toBe('wetter-koeln-4-tage.jpg');
  });

  it('teilt jeden Tag in Morgens, Mittags, Abends und Nachts', () => {
    const data = makeData();
    // Tuesday: 2° in the morning, 8° at noon, 5° in the evening, 1° at night
    for (let h = 0; h < 24; h++) {
      const t = h < 6 ? 2 : h < 12 ? 2 : h < 18 ? 8 : 5;
      data.hourly.temperature![24 + h] = t;
      data.hourly.temperature![48 + h] = h < 6 ? 1 : 6;
    }
    const forecast = buildShareForecast(data, null, 7, morning);
    expect(forecast.partLabels).toEqual(['Morgens', 'Mittags', 'Abends', 'Nachts']);
    const tuesday = forecast.days[1].parts;
    expect(tuesday.map((p) => p?.temperature)).toEqual(['2°', '8°', '5°', '1°']);
    for (const part of tuesday) expect(part?.icon).toMatch(/^\/weathericons\/sky\//);
  });

  it('markiert vergangene Tageszeiten von heute', () => {
    const forecast = buildShareForecast(makeData(), null, 3, local(0, 13));
    expect(forecast.days[0].parts.map((p) => p?.past)).toEqual([true, false, false, false]);
  });

  it('lässt fehlende Tageszeiten leer und Tage ohne Stundenwerte ohne Tageszeiten', () => {
    const data = makeData();
    // Hourly values end Wednesday at 20:00
    const end = 2 * 24 + 20;
    data.hourly.time = data.hourly.time.slice(0, end);
    const forecast = buildShareForecast(data, null, 7, morning);
    expect(forecast.days[2].parts.map((p) => p !== null)).toEqual([true, true, true, false]);
    expect(forecast.days[3].parts).toEqual([]);
  });

  it('legt alle Temperaturbalken auf eine Skala', () => {
    const data = makeData();
    data.daily.temperatureMax![1] = 12;
    data.daily.temperatureMin![1] = 0;
    const forecast = buildShareForecast(data, null, 7, morning);
    expect(forecast.days[1].bar).toMatchObject({ from: 0, to: 1 });
    expect(forecast.days[0].bar?.from).toBeCloseTo(2 / 12, 5);
    expect(forecast.days[0].bar?.to).toBeCloseTo(8 / 12, 5);
    expect(forecast.days[0].bar?.colorLow).toMatch(/^#/);
  });

  it('nimmt Hoch, Tief und Regen aus dem Konsens', () => {
    const day = (date: string, tempMax: number, precipProb: number, overall = 80) =>
      ({
        date,
        tempMax,
        tempMin: 1,
        precipSum: precipProb > 50 ? 5 : 0,
        rainSum: precipProb > 50 ? 5 : 0,
        snowSum: 0,
        sunshineHours: 2,
        windSpeed: 15,
        windGusts: 30,
        windDir: 225,
        precipProb,
        uvIndexMax: 1,
        thunderstormRisk: 0,
        confidence: { overall, temperature: overall, precipitation: overall, sunshine: overall, wind: overall },
      }) as unknown as ConsensusDayData;
    const consensus = {
      days: DAY_KEYS.slice(0, 14).map((k, i) => day(k, 10 + (i === 2 ? 1 : 0), i === 2 ? 80 : 5, i < 8 ? 80 : 35)),
      modelsUsed: ['a', 'b', 'c', 'd', 'e'],
    } as unknown as ConsensusData;

    const forecast = buildShareForecast(makeData(), consensus, 14, morning);
    expect(forecast.days).toHaveLength(14);
    expect(forecast.days[2].range).toBe('11° / 1°');
    expect(forecast.days[2].rain).toBe('80 %');
    expect(forecast.source).toBe('Tageswerte aus 5 Wettermodellen');
    expect(forecast.uncertainFrom).toBe(8);
  });

  it('nimmt Tageszeiten, Symbole und Böen aus den Stunden des Konsens', () => {
    const consensus = consensusFor(7);
    const hourly = makeData();
    hourly.hourly.temperature!.fill(15);
    const forecast = buildShareForecast(makeData(), consensus, 7, morning, { consensusHourly: hourly });
    expect(forecast.hourlyFromConsensus).toBe(true);
    expect(forecast.source).toBe('Konsens aus 3 Wettermodellen und ihren Ensembles');
    expect(forecast.days[1].parts.map((p) => p?.temperature)).toEqual(['15°', '15°', '15°', '15°']);
    // Without consensus days the consensus hours do not count
    const without = buildShareForecast(makeData(), null, 7, morning, { consensusHourly: hourly });
    expect(without.hourlyFromConsensus).toBe(false);
    expect(without.days[1].parts[0]?.temperature).toBe('6°');
  });

  it('zeigt Tageszeiten nach Wahl, ohne Wahl bei 7 Tagen ja und bei 14 nein', () => {
    const data = makeData();
    expect(buildShareForecast(data, null, 7, morning).layout).toBe('grid');
    expect(buildShareForecast(data, null, 14, morning).layout).toBe('list');
    const compact = buildShareForecast(data, null, 7, morning, { parts: false });
    expect(compact.layout).toBe('list');
    expect(compact.days[0].parts).toEqual([]);
    expect(buildShareForecast(data, null, 3, morning, { parts: false }).layout).toBe('detail');
  });

  it('verteilt 14 Tage mit Tageszeiten auf zwei Bilder zu je einer Woche', () => {
    const data = makeData();
    setRain(data, 9, 80);
    const forecast = buildShareForecast(data, null, 14, morning, { parts: true });
    expect(forecast.layout).toBe('grid');
    expect(forecast.pages).toHaveLength(2);
    const [first, second] = forecast.pages;
    expect(first.days.map((d) => plain(d.label))[0]).toBe('Heute');
    expect(second.days).toHaveLength(7);
    expect(first.periodLine).toBe('Woche 1 von 2 · 7.–13. Dezember');
    expect(second.periodLine).toBe('Woche 2 von 2 · 14.–20. Dezember');
    expect(first.headline).toBe('Die nächsten 7 Tage bleibt es trocken.');
    expect(second.headline).toMatch(/^Bis Di\.? 15\.12\. trocken, am Mi\.? 16\.12\. Regen, danach wieder trockener\.$/);
    expect([first.fileName, second.fileName]).toEqual(['wetter-koeln-14-tage-1.jpg', 'wetter-koeln-14-tage-2.jpg']);
    // Text and overall sentence stay for all 14 days
    expect(forecast.headline).toBe(second.headline);
  });

  it('setzt die Uneinigkeit auf die passende Seite', () => {
    const consensus = consensusFor(14, (i) => (i < 9 ? 80 : 30));
    const forecast = buildShareForecast(makeData(), consensus, 14, morning, { parts: true });
    expect(forecast.uncertainFrom).toBe(9);
    expect(forecast.pages.map((p) => p.uncertainFrom)).toEqual([null, 2]);
  });

  it('übersieht einen einzelnen unsicheren Tag', () => {
    const day = (date: string, overall: number) =>
      ({
        date,
        tempMax: 9,
        tempMin: 2,
        precipSum: 0,
        rainSum: 0,
        snowSum: 0,
        sunshineHours: 2,
        windSpeed: 15,
        windGusts: 30,
        windDir: 225,
        precipProb: 5,
        uvIndexMax: 1,
        thunderstormRisk: 0,
        confidence: { overall, temperature: overall, precipitation: overall, sunshine: overall, wind: overall },
      }) as unknown as ConsensusDayData;
    const consensus = {
      days: DAY_KEYS.slice(0, 7).map((k, i) => day(k, i === 3 ? 40 : 80)),
      modelsUsed: ['a', 'b', 'c'],
    } as unknown as ConsensusData;
    expect(buildShareForecast(makeData(), consensus, 7, morning).uncertainFrom).toBeNull();
  });

  describe('Satz zum Regen', () => {
    it('meldet trockene Tage', () => {
      expect(buildShareForecast(makeData(), null, 7, morning).headline).toBe('Die nächsten 7 Tage bleibt es trocken.');
    });

    it('meldet vereinzelte Schauer', () => {
      const data = makeData();
      data.daily.precipitationProbabilityMax![3] = 35;
      expect(buildShareForecast(data, null, 7, morning).headline).toBe('Meist trocken, nur vereinzelt Schauer möglich.');
    });

    it('nennt, ab wann es nass wird', () => {
      const data = makeData();
      setRain(data, 3, 80);
      setRain(data, 4, 70);
      expect(buildShareForecast(data, null, 7, morning).headline).toBe(
        'Bis Mittwoch trocken, ab Donnerstag Regen, danach wieder trockener.',
      );
    });

    it('nennt einen einzelnen nassen Tag', () => {
      const data = makeData();
      setRain(data, 1, 90);
      expect(buildShareForecast(data, null, 3, morning).headline).toBe('Heute trocken, morgen Regen.');
    });

    it('nennt, wann der Regen aufhört', () => {
      const data = makeData();
      for (const d of [0, 1, 2]) setRain(data, d, 80);
      expect(buildShareForecast(data, null, 7, morning).headline).toBe('Bis Mittwoch Regen, ab Donnerstag trockener.');
      const two = makeData();
      for (const d of [0, 1]) setRain(two, d, 80);
      expect(buildShareForecast(two, null, 7, morning).headline).toBe('Heute und morgen Regen, ab Mittwoch trockener.');
    });

    it('meldet Regen an allen Tagen', () => {
      const data = makeData();
      for (let d = 0; d < 3; d++) setRain(data, d, 80);
      expect(buildShareForecast(data, null, 3, morning).headline).toBe('An allen 3 Tagen Regen.');
    });

    it('nennt Schnee beim Namen und mischt Regen und Schnee', () => {
      const data = makeData();
      for (const d of [1, 2]) {
        setRain(data, d, 90, 6);
        data.daily.snowfallSum![d] = 5;
        data.daily.rainSum![d] = 0;
        data.daily.temperatureMax![d] = -1;
        data.daily.temperatureMin![d] = -5;
        for (let h = 0; h < 24; h++) {
          const i = d * 24 + h;
          data.hourly.temperature![i] = -3;
          data.hourly.rain![i] = 0;
          if (h >= 12 && h < 18) data.hourly.snowfall![i] = 0.7;
        }
      }
      const snowy = buildShareForecast(data, null, 3, morning);
      expect(snowy.days[1].precipLabel).toBe('Schnee');
      expect(snowy.headline).toBe('Heute trocken, ab morgen Schnee.');

      // On Thursday it rains at 8°
      setRain(data, 3, 90, 6);
      expect(buildShareForecast(data, null, 7, morning).headline).toBe(
        'Heute trocken, ab morgen Regen, teils mit Schnee, danach wieder trockener.',
      );
    });

    it('beginnt einen Satz zu einem späteren Tag mit „Am“', () => {
      const data = makeData();
      setRain(data, 7, 80);
      const forecast = buildShareForecast(data, null, 14, morning, { parts: true });
      expect(forecast.pages[1].headline).toMatch(/^Am Mo\.? 14\.12\. Regen, ab Di\.? 15\.12\. trockener\.$/);
    });

    it('nennt den Wechsel an einem einzelnen nassen Tag', () => {
      const data = makeData();
      data.daily.precipitationProbabilityMax![1] = 95;
      setHours(data, 1, 6, 12, { snow: 1, temp: -2 });
      setHours(data, 1, 12, 18, { rain: 1, temp: 4 });
      const forecast = buildShareForecast(data, null, 3, morning);
      expect(forecast.headline).toBe('Heute trocken, morgen erst Schnee, ab Mittag Regen.');
      expect(forecast.days[1].precipLabel).toBe('Schnee, dann Regen');
      expect(forecast.days[1].facts[1]).toMatch(/^Erst Schnee, ab Mittag Regen(, |$)/);
    });

    it('nennt Schauer und Schneeregen über mehrere Tage', () => {
      const showers = makeData();
      for (const d of [1, 2]) {
        showers.daily.precipitationProbabilityMax![d] = 80;
        setHours(showers, d, 13, 16, { rain: 0.8, cloud: 40 });
      }
      expect(buildShareForecast(showers, null, 3, morning).headline).toBe('Heute trocken, ab morgen Schauer.');
      const sleet = makeData();
      for (const d of [1, 2]) {
        sleet.daily.precipitationProbabilityMax![d] = 80;
        setHours(sleet, d, 8, 16, { rain: d === 1 ? 1 : 0.6, snow: d === 1 ? 0 : 0.4, temp: d === 1 ? 5 : 1 });
      }
      expect(buildShareForecast(sleet, null, 3, morning).headline).toBe(
        'Heute trocken, ab morgen Regen, teils mit Schneeregen.',
      );
    });

    it('nennt Tage nach einer Woche mit Datum', () => {
      const data = makeData();
      setRain(data, 9, 80);
      expect(buildShareForecast(data, null, 14, morning).headline).toMatch(
        /^Bis Di\.? 15\.12\. trocken, am Mi\.? 16\.12\. Regen, danach wieder trockener\.$/,
      );
    });
  });

  describe('Hinweise', () => {
    it('warnt vor gefrierendem Regen', () => {
      const data = makeData();
      setHours(data, 3, 6, 9, { rain: 0.5, temp: 2, code: 66 });
      expect(buildShareForecast(data, null, 7, morning).notes[0]).toEqual({
        icon: 'warning',
        text: 'Glätte durch gefrierenden Regen am Donnerstag',
      });
    });

    it('nennt Schneeregen als Schneeregen', () => {
      const data = makeData();
      setHours(data, 4, 8, 16, { rain: 0.6, snow: 0.4, temp: 1 });
      expect(buildShareForecast(data, null, 7, morning).notes).toContainEqual({
        icon: 'snowflake',
        text: 'Schneeregen am Freitag',
      });
    });

    it('meldet Frost mit dem kältesten Wert', () => {
      const data = makeData();
      data.daily.temperatureMin!.set([-1.2, -3.6, 1, 1, 1, 1, 1]);
      expect(buildShareForecast(data, null, 7, morning).notes).toContainEqual({
        icon: 'thermometer-cold',
        text: 'Frost an 2 Tagen, bis −4°',
      });
    });

    it('meldet Sturm mit der stärksten Böe des Modells', () => {
      const data = makeData();
      for (let h = 0; h < 24; h++) data.hourly.windGusts![4 * 24 + h] = h === 15 ? 82 : 40;
      expect(buildShareForecast(data, null, 7, morning).notes).toContainEqual({
        icon: 'wind',
        text: 'Sturmböen am Freitag, bis 82 km/h',
      });
    });

    it('meldet Hitze und den Trend zum Ende', () => {
      const data = makeData();
      data.daily.temperatureMax!.set([31, 30, 28, 24, 22, 20, 21]);
      const notes = buildShareForecast(data, null, 7, morning).notes;
      expect(notes).toContainEqual({ icon: 'thermometer-hot', text: 'Hitze an 2 Tagen, bis 31°' });
      expect(notes).toContainEqual({ icon: 'trend-down', text: 'Zum Ende 9° kühler' });
    });

    it('nennt den schönsten Tag ab sieben Tagen', () => {
      const data = makeData();
      for (const d of [0, 1, 2, 4, 5, 6]) setRain(data, d, 70);
      data.daily.sunshineDuration![3] = 7 * 3600;
      const forecast = buildShareForecast(data, null, 7, morning);
      expect(forecast.notes).toContainEqual({ icon: 'star', text: 'Schönster Tag: Donnerstag' });
      expect(forecast.days[3].best).toBe(true);
      expect(buildShareForecast(data, null, 3, morning).notes.some((n) => n.icon === 'star')).toBe(false);
    });

    it('zeigt höchstens drei Hinweise', () => {
      const data = makeData();
      data.daily.temperatureMin!.fill(-2);
      data.daily.temperatureMax!.set([33, 31, 28, 20, 18, 16, 15]);
      for (let h = 0; h < 24; h++) data.hourly.windGusts![2 * 24 + h] = 90;
      expect(buildShareForecast(data, null, 7, morning).notes).toHaveLength(3);
    });
  });

  it('fasst jeden Tag für die ausführliche Ansicht zusammen', () => {
    const data = makeData();
    setRain(data, 1, 70, 4.2);
    data.daily.windGustsMax![1] = 55;
    const forecast = buildShareForecast(data, null, 3, morning);
    expect(forecast.days[0].facts).toEqual(['3 Std. Sonne', 'trocken', 'Wind 15 km/h']);
    expect(forecast.days[1].facts).toEqual(['3 Std. Sonne', 'Regen 70 %, 4,2 mm', 'Böen bis 55 km/h']);
  });
});

describe('formatPeriod', () => {
  it('kürzt Monate nur über den Monatswechsel', () => {
    expect(formatPeriod('2026-12-08', '2026-12-14')).toBe('8.–14. Dezember');
    expect(formatPeriod('2026-12-29', '2027-01-04')).toBe('29. Dez. – 4. Jan.');
    expect(formatPeriod('2026-12-08', '2026-12-08')).toBe('8. Dezember');
  });
});

describe('buildShareForecastText', () => {
  it('nennt Mengen je Tag und Tageszeit', () => {
    const data = makeData();
    setRain(data, 1, 80, 3.6);
    setRain(data, 2, 90, 14.2);
    const forecast = buildShareForecast(data, null, 7, morning);
    expect(forecast.days[1].amount).toBe('3,6 mm');
    expect(forecast.days[2].amount).toBe('14 mm');
    expect(forecast.days[0].amount).toBeNull();
    expect(forecast.days[1].parts.map((p) => p?.amount)).toEqual([null, '3,6 mm', null, null]);
    const lines = buildShareForecastText(forecast).split('\n');
    expect(lines[4]).toMatch(/^Morgen: 8° \/ 2°, Regen .+ \(80 %, 3,6 mm\) · morgens 6°, mittags 6° \(3,6 mm\), abends 6°, nachts 6°$/);
  });

  it('nennt mit Tageszeiten die kommenden Tageszeiten je Tag', () => {
    const lines = buildShareForecastText(buildShareForecast(makeData(), null, 7, local(0, 13))).split('\n');
    expect(lines[3]).toBe('Heute: 8° / 2°, trocken · mittags 6°, abends 6°, nachts 6°');
    expect(lines[4]).toBe('Morgen: 8° / 2°, trocken · morgens 6°, mittags 6°, abends 6°, nachts 6°');
  });

  it('schreibt Zeitraum, Fazit und eine Zeile je Tag', () => {
    const data = makeData();
    setRain(data, 1, 70, 4.2);
    data.daily.precipitationProbabilityMax![2] = 15;
    const text = buildShareForecastText(buildShareForecast(data, null, 3, morning));
    expect(text.split('\n').map((line) => line.replace(/^(Mi)\./, '$1'))).toEqual([
      'Wetter in Köln, 3 Tage (7.–9. Dezember):',
      'Heute trocken, morgen Regen.',
      '',
      'Heute: 8° / 2°, trocken',
      'Morgen: 8° / 2°, Regen von Mittag bis in den Nachmittag (70 %, 4,2 mm)',
      'Mi 09.12.: 8° / 2°, meist trocken',
    ]);
  });
});
