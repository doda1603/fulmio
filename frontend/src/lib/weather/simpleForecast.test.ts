import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import { generateDailySummary } from './descriptions';
import { hourSkyCloud } from './sunshine';
import { zonedMidnight } from './utils';
import type { ConsensusData, ConsensusDayData } from '../weatherService';
import {
  buildDayParts,
  buildDayRows,
  buildNextHoursOutlook,
  dailyBasis,
  getStrongestPollen,
  mergeConsensusDaily,
} from './simpleForecast';

const TZ = 'Europe/Berlin';
const DAY_KEYS = ['2026-10-27', '2026-10-28', '2026-10-29'];

/** Local Berlin time (standard time, UTC+1) as a Date. */
function local(day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 9, 27 + day, hour - 1, minute));
}

/** Three days of hourly values from 00:00 local time on October 27, dry and 10 °C. */
function makeData(hours = 72): WeatherData {
  const time = Array.from({ length: hours }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));
  const hf = (v: number) => new Float32Array(time.length).fill(v);
  const df = (v: number) => new Float32Array(DAY_KEYS.length).fill(v);
  return {
    location: {
      latitude: 52.5,
      longitude: 13.4,
      elevation: 40,
      timezone: TZ,
      timezoneAbbreviation: 'CET',
    },
    current: {
      time: local(0, 10),
      temperature: 10,
      humidity: 70,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 40,
      windSpeed: 10,
      windDirection: 225,
      windGusts: 20,
      surfacePressure: 1012,
      weatherCode: 2,
    },
    hourly: {
      time,
      temperature: hf(10),
      humidity: hf(70),
      dewPoint: hf(5),
      precipitationProbability: hf(5),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(40),
      windSpeed: hf(10),
      windDirection: hf(225),
      windGusts: hf(20),
      isDay: new Float32Array(time.map((_, i) => (i % 24 >= 7 && i % 24 < 17 ? 1 : 0))),
      thunderstormProbability: hf(0),
      weatherCode: hf(2),
    },
    daily: {
      time: DAY_KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...DAY_KEYS],
      temperatureMax: df(14),
      temperatureMin: df(6),
      sunrise: DAY_KEYS.map((_, d) => local(d, 7, 12)),
      sunset: DAY_KEYS.map((_, d) => local(d, 16, 45)),
      daylightDuration: df(9.5 * 3600),
      sunshineDuration: df(3 * 3600),
      uvIndexMax: df(2),
      rainSum: df(0),
      showersSum: df(0),
      snowfallSum: df(0),
      precipitationSum: df(0),
      precipitationProbabilityMax: df(5),
      windSpeedMax: df(20),
      windGustsMax: df(40),
      windDirectionDominant: df(225),
      dewPointMax: df(7),
      dewPointMin: df(3),
    },
  };
}

/** Sets rain (mm) and rain risk for hours from 00:00 on October 27. */
function setRain(data: WeatherData, fromHour: number, toHour: number, mm = 1.2, prob = 80) {
  for (let i = fromHour; i < toHour; i++) {
    data.hourly.precipitation![i] = mm;
    data.hourly.rain![i] = mm;
    data.hourly.precipitationProbability![i] = prob;
  }
}

/** Full cloud cover: rain during the day is then rain, not showers */
function overcast(data: WeatherData, fromHour: number, toHour: number) {
  for (let i = fromHour; i < toHour; i++) data.hourly.cloudCover![i] = 100;
}

describe('buildNextHoursOutlook', () => {
  it('meldet trockene 12 Stunden', () => {
    const outlook = buildNextHoursOutlook(makeData(), local(0, 10, 30));
    expect(outlook).toEqual({ icon: 'drop-slash', text: 'Die nächsten 12 Stunden trocken', tone: 'dry' });
  });

  it('nennt den Beginn des Regens', () => {
    const data = makeData();
    setRain(data, 15, 18);
    overcast(data, 15, 18);
    expect(buildNextHoursOutlook(data, local(0, 10, 30))?.text).toBe('Ab 15 Uhr Regen');
  });

  it('nennt Schauer, wo die Symbole Schauer zeigen', () => {
    const data = makeData();
    setRain(data, 15, 17);
    expect(buildNextHoursOutlook(data, local(0, 10, 30))?.text).toBe('Ab 15 Uhr Schauer');
  });

  it('nennt das Ende, wenn es gerade regnet', () => {
    const data = makeData();
    setRain(data, 9, 13);
    overcast(data, 9, 13);
    const outlook = buildNextHoursOutlook(data, local(0, 10, 30));
    expect(outlook?.text).toBe('Regen bis etwa 13 Uhr');
    expect(outlook?.tone).toBe('wet');
  });

  it('erkennt Schnee', () => {
    const data = makeData();
    for (let i = 14; i < 16; i++) {
      data.hourly.precipitation![i] = 1;
      data.hourly.snowfall![i] = 0.7;
      data.hourly.precipitationProbability![i] = 90;
    }
    expect(buildNextHoursOutlook(data, local(0, 10))?.text).toBe('Ab 14 Uhr Schnee');
  });

  it('nennt Schneeregen beim Namen', () => {
    const data = makeData();
    for (let i = 14; i < 17; i++) {
      data.hourly.precipitation![i] = 1;
      data.hourly.rain![i] = 0.6;
      data.hourly.snowfall![i] = 0.4;
      data.hourly.temperature![i] = 1;
      data.hourly.precipitationProbability![i] = 90;
    }
    const outlook = buildNextHoursOutlook(data, local(0, 10));
    expect(outlook?.text).toBe('Ab 14 Uhr Schneeregen');
    expect(outlook?.icon).toBe('cloud-snow');
  });

  it('nennt den Wechsel von Regen zu Schnee', () => {
    const data = makeData();
    setRain(data, 10, 14);
    overcast(data, 10, 20);
    for (let i = 14; i < 18; i++) {
      data.hourly.rain![i] = 0;
      data.hourly.snowfall![i] = 1;
      data.hourly.precipitation![i] = 0.7;
      data.hourly.precipitationProbability![i] = 90;
      data.hourly.temperature![i] = -1;
    }
    expect(buildNextHoursOutlook(data, local(0, 10, 30))?.text).toBe('Regen, ab 14 Uhr Schnee, bis etwa 18 Uhr');
    expect(buildNextHoursOutlook(data, local(0, 8))?.text).toBe('Ab 10 Uhr Regen, ab 14 Uhr Schnee');
  });

  it('übergeht eine einzelne Stunde anderer Art', () => {
    const data = makeData();
    setRain(data, 10, 16);
    overcast(data, 10, 16);
    data.hourly.rain![12] = 0;
    data.hourly.snowfall![12] = 1;
    data.hourly.temperature![12] = -1;
    expect(buildNextHoursOutlook(data, local(0, 10, 30))?.text).toBe('Regen bis etwa 16 Uhr');
  });

  it('nimmt die Art von jetzt vom Radar', () => {
    const data = makeData();
    setRain(data, 10, 13);
    overcast(data, 10, 13);
    data.precipInsight = { kind: 'raining', isSnow: true, noun: 'Schneeregen' };
    const outlook = buildNextHoursOutlook(data, local(0, 10, 30));
    expect(outlook?.text).toBe('Schneeregen bis etwa 13 Uhr');
    expect(outlook?.icon).toBe('cloud-snow');
  });

  it('nennt bei Kälte Schnee- statt Schauerrisiko', () => {
    const data = makeData();
    setRain(data, 15, 17, 0.3, 40);
    data.hourly.temperature!.fill(-3);
    expect(buildNextHoursOutlook(data, local(0, 10))?.text).toBe('Meist trocken · Schneerisiko bis 40 %');
  });

  it('sagt „Mitternacht“ statt „morgen 0 Uhr“', () => {
    const data = makeData();
    setRain(data, 20, 24);
    expect(buildNextHoursOutlook(data, local(0, 20, 30))?.text).toBe('Regen bis etwa Mitternacht');
    const later = makeData();
    setRain(later, 24, 27);
    expect(buildNextHoursOutlook(later, local(0, 21))?.text).toBe('Regen ab Mitternacht');
  });

  it('kennzeichnet Regen am Folgetag', () => {
    const data = makeData();
    setRain(data, 24 + 2, 24 + 5);
    expect(buildNextHoursOutlook(data, local(0, 20))?.text).toBe('Regen ab morgen 2 Uhr');
  });

  it('ignoriert Stunden mit geringem Regenrisiko, nennt aber das Schauerrisiko', () => {
    const data = makeData();
    setRain(data, 15, 17, 0.3, 40);
    const outlook = buildNextHoursOutlook(data, local(0, 10));
    expect(outlook?.text).toBe('Meist trocken · Schauerrisiko bis 40 %');
    expect(outlook?.tone).toBe('maybe');
  });

  it('übernimmt angekündigten Radar-Regen, auch wenn die Stunden trocken bleiben', () => {
    const data = makeData();
    data.precipInsight = { kind: 'rain_in', minutes: 99 };
    const outlook = buildNextHoursOutlook(data, local(0, 20, 31));
    expect(outlook?.text).toBe('Regen ab etwa 22:10 Uhr');
    expect(outlook?.tone).toBe('wet');
  });

  it('folgt dem Radar, wenn es trocken meldet', () => {
    const data = makeData();
    setRain(data, 10, 11);
    data.precipInsight = { kind: 'dry' };
    expect(buildNextHoursOutlook(data, local(0, 10, 30))?.tone).not.toBe('wet');
  });
});

describe('buildDayParts', () => {
  it('liefert vier Abschnitte, nachts aus dem Folgetag', () => {
    const data = makeData();
    for (let i = 24; i < 30; i++) data.hourly.temperature![i] = 2;
    const parts = buildDayParts(data, 0, local(0, 14));
    expect(parts.map((p) => p.label)).toEqual(['Morgens', 'Mittags', 'Abends', 'Nachts']);
    expect(parts[3].temperature).toBe(2);
    expect(parts[0].past).toBe(true);
    expect(parts[1].past).toBe(false);
  });

  it('fasst Regen und Risiko je Abschnitt zusammen', () => {
    const data = makeData();
    setRain(data, 13, 15, 0.5, 70);
    const afternoon = buildDayParts(data, 0, local(0, 8)).find((p) => p.key === 'afternoon');
    expect(afternoon?.precipProbability).toBe(70);
    expect(afternoon?.precipitation).toBeCloseTo(1);
  });

  it('lässt Abschnitte ohne Stundenwerte weg', () => {
    const parts = buildDayParts(makeData(), 2, local(0, 8));
    expect(parts.map((p) => p.key)).toEqual(['morning', 'afternoon', 'evening']);
  });
});

describe('buildDayRows', () => {
  it('beschriftet Heute, Morgen und Wochentage', () => {
    const rows = buildDayRows(makeData(), local(0, 9));
    expect(rows.map((r) => r.label).slice(0, 2)).toEqual(['Heute', 'Morgen']);
    // "Do" or "Do." depending on the ICU data
    expect(rows[2].label).toMatch(/^Do/);
    expect(rows[0].dateLabel).toBe('27.10.');
    expect(rows[0].isToday).toBe(true);
  });

  it('überspringt vergangene Tage', () => {
    const rows = buildDayRows(makeData(), local(1, 9));
    expect(rows[0].label).toBe('Heute');
    expect(rows[0].index).toBe(1);
    expect(rows).toHaveLength(2);
  });
});

describe('Tagessymbol: Sturm, Nebel und Gewitter', () => {
  const iconOf = (data: WeatherData, day = 0) => buildDayRows(data, local(0, 9))[day].icon;

  it('zeigt Sturm ab 65 km/h Böen am Tag', () => {
    const data = makeData();
    data.daily.windGustsMax![1] = 82;
    expect(iconOf(data, 0)).not.toContain('sturm');
    expect(iconOf(data, 1)).toBe('/weathericons/sturm.svg');
  });

  it('zeigt Nebel, wenn er mindestens den halben Tag hängt', () => {
    const data = makeData();
    data.hourly.visibility = new Float32Array(data.hourly.time.length).fill(20000);
    // Daylight hours are 7:00 to 16:00: day 1 fog until 13:00, day 2 only until 9:00
    for (let h = 0; h < 13; h++) data.hourly.visibility[h] = 300;
    for (let h = 24; h < 24 + 9; h++) data.hourly.visibility[h] = 300;
    data.hourly.humidity!.fill(97);
    // A foggy day has hardly any sun; with a lot of reported sun the sun icon would remain
    data.daily.sunshineDuration![0] = 3600;
    expect(iconOf(data, 0)).toBe('/weathericons/nebel.svg');
    expect(iconOf(data, 1)).not.toContain('nebel');
  });

  it('zeigt keinen Nebel, wenn die Luft dafür zu trocken ist', () => {
    const data = makeData();
    data.hourly.visibility = new Float32Array(data.hourly.time.length).fill(300);
    data.daily.sunshineDuration![0] = 3600;
    // makeData has 70 % humidity
    expect(iconOf(data, 0)).not.toContain('nebel');
  });

  it('behält Gewitter, auch wenn zwischendurch die Sonne scheint', () => {
    const data = makeData();
    data.daily.sunshineDuration![0] = 5 * 3600;
    data.daily.rainSum![0] = 6;
    data.daily.precipitationSum![0] = 6;
    data.daily.precipitationProbabilityMax![0] = 80;
    for (let h = 14; h < 17; h++) data.hourly.thunderstormProbability![h] = 70;
    expect(iconOf(data, 0)).toBe('/weathericons/thunder.svg');
  });

  it('zeigt Gewitter, wenn eine Stunde labile Luft und Regen zugleich hat', () => {
    const data = makeData();
    data.hourly.cape = new Float32Array(data.hourly.time.length).fill(0);
    // Day 1: instability and rain in the same hour. Day 2: rain in the morning, instability in the evening
    data.hourly.cape[15] = 1500;
    setRain(data, 15, 16, 2);
    data.hourly.cape[24 + 18] = 1500;
    setRain(data, 24 + 6, 24 + 7, 2);
    expect(iconOf(data, 0)).toBe('/weathericons/thunder.svg');
    expect(iconOf(data, 1)).not.toContain('thunder');
  });

  it('zeigt Gewitterstunden auch an Konsens-Tagen', () => {
    const consensus = makeConsensus();
    const data = makeData();
    data.hourly.cape = new Float32Array(data.hourly.time.length).fill(0);
    data.hourly.cape[15] = 1500;
    setRain(data, 15, 16, 2);
    const rows = buildDayRows(mergeConsensusDaily(data, consensus), local(0, 9), consensus);
    expect(rows[0].icon).toBe('/weathericons/thunder.svg');
    expect(rows[1].icon).not.toContain('thunder');
  });

  it('nimmt für Konsens-Tage dessen Böen und die Sicht aus den Stundenwerten', () => {
    const consensus = makeConsensus();
    consensus.days[0].windGusts = 90;
    // Day 2 dry, otherwise the icon shows the rain instead of fog
    Object.assign(consensus.days[1], { precipSum: 0, rainSum: 0, precipProb: 10, sunshineHours: 0 });
    const data = makeData();
    data.hourly.visibility = new Float32Array(data.hourly.time.length).fill(20000);
    for (let h = 24; h < 48; h++) data.hourly.visibility[h] = 200;
    data.hourly.humidity!.fill(97);
    const rows = buildDayRows(mergeConsensusDaily(data, consensus), local(0, 9), consensus);
    expect(rows[0].icon).toContain('/weathericons/sturm');
    expect(rows[1].icon).toBe('/weathericons/nebel.svg');
  });
});

describe('Symbole der Wetterseite passen zueinander', () => {
  it('zeigt am Konsens-Tag Sturm, wenn eine Stunde des Modells Sturm hat', () => {
    // Freiburg, November 15, 2026: model 68 km/h, consensus (mean of the runs) 57 km/h
    const consensus = makeConsensus();
    consensus.days[0].windGusts = 57;
    const data = makeData();
    data.hourly.windGusts![20] = 68;
    const merged = mergeConsensusDaily(data, consensus);
    const rows = buildDayRows(merged, local(0, 9), consensus);
    expect(rows[0].icon).toBe('/weathericons/sturm_rain.svg');
    expect(rows[1].icon).not.toContain('sturm');
    const evening = buildDayParts(merged, 0, local(0, 9)).find((p) => p.key === 'evening');
    expect(evening?.icon).toContain('/weathericons/sturm');
  });

  it('nennt neben dem Sturmsymbol die Böe, die es auslöst', () => {
    const consensus = makeConsensus();
    consensus.days[0].windGusts = 57;
    consensus.days[1].windGusts = 57;
    const data = makeData();
    data.hourly.windGusts![20] = 68;
    const merged = mergeConsensusDaily(data, consensus);
    const rows = buildDayRows(merged, local(0, 9), consensus);
    expect(rows[0]).toMatchObject({ storm: true, windGustsMax: 68 });
    expect(rows[1]).toMatchObject({ storm: false, windGustsMax: 57 });
    expect(generateDailySummary(merged, 0)).toContain('Sturmböen bis 68 km/h');
    expect(generateDailySummary(merged, 1)).not.toContain('Sturm');
  });

  it('nimmt mit Sonnen-Mix dessen Sonnenstunden für das Konsens-Symbol', () => {
    const consensus = makeConsensus();
    Object.assign(consensus.days[0], { precipSum: 0, rainSum: 0, precipProb: 5, sunshineHours: 0 });
    const data = makeData();
    data.daily.sunshineDuration![0] = 9 * 3600;
    const iconOf = (d: WeatherData) => buildDayRows(mergeConsensusDaily(d, consensus), local(0, 9), consensus)[0].icon;
    expect(iconOf(data)).toBe('/weathericons/day_cloud.svg');
    data.sunshine = {} as WeatherData['sunshine'];
    expect(iconOf(data)).toBe('/weathericons/sunny.svg');
  });

  it('zeigt im Tagesabschnitt Regen nach der Menge, nicht nach dem Risiko', () => {
    const data = makeData();
    // Dry at noon with a high risk, wet in the evening with a low one
    setRain(data, 12, 18, 0, 95);
    setRain(data, 18, 21, 1, 40);
    const parts = buildDayParts(data, 0, local(0, 8));
    expect(parts.find((p) => p.key === 'afternoon')?.icon).not.toMatch(/rain|sleet|snow/);
    expect(parts.find((p) => p.key === 'evening')?.icon).toMatch(/rain/);
  });
});

describe('getStrongestPollen', () => {
  it('ist null ohne Luftdaten', () => {
    expect(getStrongestPollen(makeData(), local(0, 10))).toBeNull();
  });

  it('wählt die stärkste Pollenart', () => {
    const data = makeData();
    const time = data.hourly.time;
    const f = (v: number) => new Float32Array(time.length).fill(v);
    data.airQuality = {
      time,
      europeanAQI: f(25),
      pm10: null,
      pm2_5: null,
      nitrogenDioxide: null,
      ozone: null,
      sulphurDioxide: null,
      alderPollen: f(0),
      birchPollen: f(30),
      grassPollen: f(4),
      mugwortPollen: null,
      olivePollen: null,
      ragweedPollen: null,
    };
    const pollen = getStrongestPollen(data, local(0, 10));
    expect(pollen?.name).toBe('Birke');
    expect(pollen?.alert.level).toBeGreaterThan(0);
  });
});

/** Consensus for the first two days (only the fields read here). */
function makeConsensus(): ConsensusData {
  const day = (date: string, tempMax: number, overall: number) =>
    ({
      date,
      tempMax,
      tempMin: 4,
      precipSum: 2.4,
      rainSum: 2.4,
      snowSum: 0,
      sunshineHours: 5,
      windSpeed: 25,
      windGusts: 50,
      windDir: 270,
      precipProb: 65,
      uvIndexMax: 3,
      thunderstormRisk: 0,
      confidence: { overall, temperature: overall, precipitation: overall, sunshine: overall, wind: overall },
    }) as unknown as ConsensusDayData;
  return {
    days: [day('2026-10-27', 15.4, 85), day('2026-10-28', 16.2, 55)],
    modelsUsed: ['best_match', 'ecmwf_ifs', 'gfs_seamless'],
  } as unknown as ConsensusData;
}

describe('mergeConsensusDaily', () => {
  it('lässt die Daten ohne Konsens unverändert', () => {
    const data = makeData();
    expect(mergeConsensusDaily(data, null)).toBe(data);
  });

  it('ersetzt die Tageswerte je Datum und lässt die übrigen Tage beim Modell', () => {
    const data = makeData();
    const merged = mergeConsensusDaily(data, makeConsensus());
    expect(merged.daily.temperatureMax![0]).toBeCloseTo(15.4);
    expect(merged.daily.temperatureMax![1]).toBeCloseTo(16.2);
    expect(merged.daily.temperatureMax![2]).toBe(14);
    expect(merged.daily.temperatureMin![0]).toBe(4);
    expect(merged.daily.precipitationProbabilityMax![0]).toBe(65);
    expect(merged.daily.sunshineDuration![0]).toBe(5 * 3600);
    expect(merged.daily.windDirectionDominant![0]).toBe(270);
    // The original stays untouched, hourly values are the same
    expect(data.daily.temperatureMax![0]).toBe(14);
    expect(merged.hourly).toBe(data.hourly);
  });
});

describe('buildDayRows mit Konsens', () => {
  it('zeigt nur Konsens-Tage mit Konsenswerten und Einigkeit', () => {
    const consensus = makeConsensus();
    const merged = mergeConsensusDaily(makeData(), consensus);
    const rows = buildDayRows(merged, local(0, 9), consensus);
    expect(rows).toHaveLength(2);
    expect(rows[0].tempMax).toBeCloseTo(15.4);
    expect(rows[0].sunshineHours).toBe(5);
    expect(rows[0].agreement).toBe(85);
    expect(rows[1].agreement).toBe(55);
  });

  it('fällt ohne Konsens auf alle Modelltage zurück', () => {
    const rows = buildDayRows(makeData(), local(0, 9), null);
    expect(rows).toHaveLength(3);
    expect(rows[0].agreement).toBeNull();
  });
});

describe('dailyBasis', () => {
  it('rechnet mit Konsens-Tagen und Konsens-Stunden ganz aus dem Konsens', () => {
    const consensus = makeConsensus();
    const hourly = makeData();
    hourly.hourly.temperature!.fill(3);
    const basis = dailyBasis(makeData(), consensus, hourly);
    expect(basis.hourlyFromConsensus).toBe(true);
    expect(basis.hourly).toBe(hourly);
    expect(basis.dailyData.hourly).toBe(hourly.hourly);
    expect(basis.dailyData.daily.temperatureMax![0]).toBeCloseTo(15.4);
    expect(buildDayParts(basis.hourly, 1, local(0, 9))[0].temperature).toBe(3);
  });

  it('zählt Neuschnee je Tag aus den Stunden zusammen, wie die Winterkarte', () => {
    const hourly = makeData();
    hourly.hourly.snowfall = Float32Array.from(hourly.hourly.time, (t) =>
      t >= local(1, 6) && t < local(1, 10) ? 0.5 : 0,
    );
    hourly.daily.snowfallSum = new Float32Array(hourly.daily.time.length).fill(9);
    const { daily } = dailyBasis(makeData(), makeConsensus(), hourly).dailyData;
    expect(daily.snowfallSum![0]).toBe(0);
    expect(daily.snowfallSum![1]).toBeCloseTo(2);
  });

  it('gibt den Konsens-Stunden den Sonnen-Mix der Ansicht, die Tage behalten die Sonne des Konsens', () => {
    const consensus = makeConsensus();
    const view = makeData();
    const n = view.hourly.time.length;
    view.hourly.sunshineDuration = new Float32Array(n).fill(3600);
    view.sunshine = {
      possibleHourly: new Float32Array(n).fill(3600),
      possibleMinutely15: null,
      possibleDaily: [],
    } as unknown as NonNullable<WeatherData['sunshine']>;
    const hourly = makeData();
    // Its own time axis: one hour later than the view's
    hourly.hourly.time = hourly.hourly.time.map((t) => new Date(t.getTime() + 3600_000));
    hourly.hourly.cloudCover!.fill(90);

    const basis = dailyBasis(view, consensus, hourly);
    // Full sun despite 90 % model clouds: 90 / 3
    expect(hourSkyCloud(basis.hourly, 11, true)).toBe(30);
    // The view does not know the last hour, there the consensus clouds remain
    expect(hourSkyCloud(basis.hourly, n - 1, true)).toBe(90);
    expect(basis.dailyData.daily.sunshineDuration![0]).toBe(5 * 3600);
    expect(buildDayRows(basis.dailyData, local(0, 9), consensus)[0].sunshineHours).toBe(5);
    expect(hourly.sunshine).toBeUndefined();
  });

  it('nimmt die Stunden des Modells, solange Konsens-Stunden oder -Tage fehlen', () => {
    const data = makeData();
    const consensus = makeConsensus();
    const withoutHours = dailyBasis(data, consensus, null);
    expect(withoutHours.hourlyFromConsensus).toBe(false);
    expect(withoutHours.hourly).toBe(data);
    expect(withoutHours.dailyData.daily.temperatureMax![0]).toBeCloseTo(15.4);
    const withoutDays = dailyBasis(data, null, makeData());
    expect(withoutDays.hourly).toBe(data);
    expect(withoutDays.dailyData).toBe(data);
  });
});
