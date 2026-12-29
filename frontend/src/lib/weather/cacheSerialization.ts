import type { WeatherData } from './types';

/** Prepare WeatherData for JSON sessionStorage (dates → ISO strings, Float32Array → number[]). */
export function prepareWeatherDataForCache(data: WeatherData): unknown {
  const convert = (arr: Float32Array | null): number[] | null =>
    arr ? Array.from(arr) : null;
  const datesToStrings = (dates: Date[]): string[] =>
    dates.map((d) => d.toISOString());

  return {
    ...data,
    current: {
      ...data.current,
      time: data.current.time.toISOString(),
    },
    hourly: {
      ...data.hourly,
      time: datesToStrings(data.hourly.time),
      temperature: convert(data.hourly.temperature),
      humidity: convert(data.hourly.humidity),
      dewPoint: convert(data.hourly.dewPoint),
      precipitationProbability: convert(data.hourly.precipitationProbability),
      precipitation: convert(data.hourly.precipitation),
      rain: convert(data.hourly.rain),
      showers: convert(data.hourly.showers),
      snowfall: convert(data.hourly.snowfall),
      cloudCover: convert(data.hourly.cloudCover),
      windSpeed: convert(data.hourly.windSpeed),
      windDirection: convert(data.hourly.windDirection),
      windGusts: convert(data.hourly.windGusts),
      isDay: convert(data.hourly.isDay),
      thunderstormProbability: convert(data.hourly.thunderstormProbability),
      weatherCode: convert(data.hourly.weatherCode),
      surfacePressure: convert(data.hourly.surfacePressure ?? null),
      cape: convert(data.hourly.cape ?? null),
      liftedIndex: convert(data.hourly.liftedIndex ?? null),
      visibility: convert(data.hourly.visibility ?? null),
      freezingLevelHeight: convert(data.hourly.freezingLevelHeight ?? null),
      cloudCoverLow: convert(data.hourly.cloudCoverLow ?? null),
      cloudCoverMid: convert(data.hourly.cloudCoverMid ?? null),
      cloudCoverHigh: convert(data.hourly.cloudCoverHigh ?? null),
      windSpeed700: convert(data.hourly.windSpeed700 ?? null),
      windDirection700: convert(data.hourly.windDirection700 ?? null),
      sunshineDuration: convert(data.hourly.sunshineDuration ?? null),
      snowDepth: convert(data.hourly.snowDepth ?? null),
      groundTemperature: convert(data.hourly.groundTemperature ?? null),
    },
    daily: {
      ...data.daily,
      time: datesToStrings(data.daily.time),
      sunrise: datesToStrings(data.daily.sunrise),
      sunset: datesToStrings(data.daily.sunset),
      temperatureMax: convert(data.daily.temperatureMax),
      temperatureMin: convert(data.daily.temperatureMin),
      daylightDuration: convert(data.daily.daylightDuration),
      sunshineDuration: convert(data.daily.sunshineDuration),
      uvIndexMax: convert(data.daily.uvIndexMax),
      rainSum: convert(data.daily.rainSum),
      showersSum: convert(data.daily.showersSum),
      snowfallSum: convert(data.daily.snowfallSum),
      precipitationSum: convert(data.daily.precipitationSum),
      precipitationProbabilityMax: convert(data.daily.precipitationProbabilityMax),
      windSpeedMax: convert(data.daily.windSpeedMax),
      windGustsMax: convert(data.daily.windGustsMax),
      windDirectionDominant: convert(data.daily.windDirectionDominant),
      dewPointMax: convert(data.daily.dewPointMax),
      dewPointMin: convert(data.daily.dewPointMin),
    },
    airQuality: data.airQuality
      ? {
          time: datesToStrings(data.airQuality.time),
          europeanAQI: convert(data.airQuality.europeanAQI),
          pm10: convert(data.airQuality.pm10),
          pm2_5: convert(data.airQuality.pm2_5),
          nitrogenDioxide: convert(data.airQuality.nitrogenDioxide),
          ozone: convert(data.airQuality.ozone),
          sulphurDioxide: convert(data.airQuality.sulphurDioxide),
          alderPollen: convert(data.airQuality.alderPollen),
          birchPollen: convert(data.airQuality.birchPollen),
          grassPollen: convert(data.airQuality.grassPollen),
          mugwortPollen: convert(data.airQuality.mugwortPollen),
          olivePollen: convert(data.airQuality.olivePollen),
          ragweedPollen: convert(data.airQuality.ragweedPollen),
        }
      : undefined,
    ...(data.minutely15
      ? {
          minutely15: {
            time: datesToStrings(data.minutely15.time),
            temperature: convert(data.minutely15.temperature),
            humidity: convert(data.minutely15.humidity),
            precipitationProbability: convert(data.minutely15.precipitationProbability),
            precipitation: convert(data.minutely15.precipitation),
            rain: convert(data.minutely15.rain),
            snowfall: convert(data.minutely15.snowfall),
            snowfallHeight: convert(data.minutely15.snowfallHeight),
            freezingLevelHeight: convert(data.minutely15.freezingLevelHeight),
            sunshineDuration: convert(data.minutely15.sunshineDuration),
            weatherCode: convert(data.minutely15.weatherCode),
            windSpeed: convert(data.minutely15.windSpeed),
            windDirection: convert(data.minutely15.windDirection),
            windGusts: convert(data.minutely15.windGusts),
            lightningPotential: convert(data.minutely15.lightningPotential),
            isDay: convert(data.minutely15.isDay),
          },
        }
      : {}),
    precipSourceUntil: data.precipSourceUntil ?? null,
    precipInsight: data.precipInsight ?? null,
    nowcastSteps: data.nowcastSteps ?? undefined,
    nowcastPrecipType: data.nowcastPrecipType,
    thunderstormCells: data.thunderstormCells,
    sunshine: data.sunshine
      ? {
          ...data.sunshine,
          issuedAt: data.sunshine.issuedAt.toISOString(),
          observedUntil: data.sunshine.observedUntil?.toISOString() ?? null,
          nowTime: data.sunshine.nowTime?.toISOString() ?? null,
          possibleHourly: convert(data.sunshine.possibleHourly),
          possibleMinutely15: convert(data.sunshine.possibleMinutely15),
        }
      : undefined,
  };
}

/** Restore WeatherData after JSON.parse from sessionStorage. */
export function restoreWeatherDataFromCache(data: unknown): WeatherData {
  const raw = data as Record<string, any>;
  const toFloat32 = (arr: number[] | null | undefined): Float32Array | null => {
    if (!arr || !Array.isArray(arr)) return null;
    // JSON.stringify turns NaN into null; new Float32Array([null]) would give 0 instead of "no value"
    return Float32Array.from(arr, (v) => (v == null ? NaN : v));
  };

  return {
    ...raw,
    current: {
      ...raw.current,
      time: new Date(raw.current.time),
    },
    hourly: {
      ...raw.hourly,
      time: (raw.hourly.time || []).map((t: string) => new Date(t)),
      temperature: toFloat32(raw.hourly.temperature),
      humidity: toFloat32(raw.hourly.humidity),
      dewPoint: toFloat32(raw.hourly.dewPoint),
      precipitationProbability: toFloat32(raw.hourly.precipitationProbability),
      precipitation: toFloat32(raw.hourly.precipitation),
      rain: toFloat32(raw.hourly.rain),
      showers: toFloat32(raw.hourly.showers),
      snowfall: toFloat32(raw.hourly.snowfall),
      cloudCover: toFloat32(raw.hourly.cloudCover),
      windSpeed: toFloat32(raw.hourly.windSpeed),
      windDirection: toFloat32(raw.hourly.windDirection),
      windGusts: toFloat32(raw.hourly.windGusts),
      isDay: toFloat32(raw.hourly.isDay),
      thunderstormProbability: toFloat32(raw.hourly.thunderstormProbability),
      weatherCode: toFloat32(raw.hourly.weatherCode),
      surfacePressure: toFloat32(raw.hourly.surfacePressure),
      cape: toFloat32(raw.hourly.cape),
      liftedIndex: toFloat32(raw.hourly.liftedIndex),
      visibility: toFloat32(raw.hourly.visibility),
      freezingLevelHeight: toFloat32(raw.hourly.freezingLevelHeight),
      cloudCoverLow: toFloat32(raw.hourly.cloudCoverLow),
      cloudCoverMid: toFloat32(raw.hourly.cloudCoverMid),
      cloudCoverHigh: toFloat32(raw.hourly.cloudCoverHigh),
      windSpeed700: toFloat32(raw.hourly.windSpeed700),
      windDirection700: toFloat32(raw.hourly.windDirection700),
      sunshineDuration: toFloat32(raw.hourly.sunshineDuration),
      snowDepth: toFloat32(raw.hourly.snowDepth),
      groundTemperature: toFloat32(raw.hourly.groundTemperature),
    },
    daily: {
      ...raw.daily,
      time: (raw.daily.time || []).map((t: string) => new Date(t)),
      sunrise: (raw.daily.sunrise || []).map((t: string) => new Date(t)),
      sunset: (raw.daily.sunset || []).map((t: string) => new Date(t)),
      temperatureMax: toFloat32(raw.daily.temperatureMax),
      temperatureMin: toFloat32(raw.daily.temperatureMin),
      daylightDuration: toFloat32(raw.daily.daylightDuration),
      sunshineDuration: toFloat32(raw.daily.sunshineDuration),
      uvIndexMax: toFloat32(raw.daily.uvIndexMax),
      rainSum: toFloat32(raw.daily.rainSum),
      showersSum: toFloat32(raw.daily.showersSum),
      snowfallSum: toFloat32(raw.daily.snowfallSum),
      precipitationSum: toFloat32(raw.daily.precipitationSum),
      precipitationProbabilityMax: toFloat32(raw.daily.precipitationProbabilityMax),
      windSpeedMax: toFloat32(raw.daily.windSpeedMax),
      windGustsMax: toFloat32(raw.daily.windGustsMax),
      windDirectionDominant: toFloat32(raw.daily.windDirectionDominant),
      dewPointMax: toFloat32(raw.daily.dewPointMax),
      dewPointMin: toFloat32(raw.daily.dewPointMin),
    },
    airQuality: raw.airQuality
      ? {
          time: (raw.airQuality.time || []).map((t: string) => new Date(t)),
          europeanAQI: toFloat32(raw.airQuality.europeanAQI),
          pm10: toFloat32(raw.airQuality.pm10),
          pm2_5: toFloat32(raw.airQuality.pm2_5),
          nitrogenDioxide: toFloat32(raw.airQuality.nitrogenDioxide),
          ozone: toFloat32(raw.airQuality.ozone),
          sulphurDioxide: toFloat32(raw.airQuality.sulphurDioxide),
          alderPollen: toFloat32(raw.airQuality.alderPollen),
          birchPollen: toFloat32(raw.airQuality.birchPollen),
          grassPollen: toFloat32(raw.airQuality.grassPollen),
          mugwortPollen: toFloat32(raw.airQuality.mugwortPollen),
          olivePollen: toFloat32(raw.airQuality.olivePollen),
          ragweedPollen: toFloat32(raw.airQuality.ragweedPollen),
        }
      : undefined,
    ...(raw.minutely15
      ? {
          minutely15: {
            time: (raw.minutely15.time || []).map((t: string) => new Date(t)),
            temperature: toFloat32(raw.minutely15.temperature),
            humidity: toFloat32(raw.minutely15.humidity),
            precipitationProbability: toFloat32(raw.minutely15.precipitationProbability),
            precipitation: toFloat32(raw.minutely15.precipitation),
            rain: toFloat32(raw.minutely15.rain),
            snowfall: toFloat32(raw.minutely15.snowfall),
            snowfallHeight: toFloat32(raw.minutely15.snowfallHeight),
            freezingLevelHeight: toFloat32(raw.minutely15.freezingLevelHeight),
            sunshineDuration: toFloat32(raw.minutely15.sunshineDuration),
            weatherCode: toFloat32(raw.minutely15.weatherCode),
            windSpeed: toFloat32(raw.minutely15.windSpeed),
            windDirection: toFloat32(raw.minutely15.windDirection),
            windGusts: toFloat32(raw.minutely15.windGusts),
            lightningPotential: toFloat32(raw.minutely15.lightningPotential),
            isDay: toFloat32(raw.minutely15.isDay),
          },
        }
      : {}),
    precipSourceUntil: raw.precipSourceUntil
      ? new Date(raw.precipSourceUntil)
      : (raw.precipSourceUntil ?? null),
    precipInsight: raw.precipInsight
      ? {
          ...raw.precipInsight,
          until: raw.precipInsight.until
            ? new Date(raw.precipInsight.until)
            : raw.precipInsight.until,
        }
      : (raw.precipInsight ?? null),
    nowcastSteps: Array.isArray(raw.nowcastSteps)
      ? raw.nowcastSteps.map(
          (s: { time: string; precipitation: number; rateMmH: number }) => ({
            time: new Date(s.time),
            precipitation: s.precipitation,
            rateMmH: s.rateMmH,
          }),
        )
      : raw.nowcastSteps,
    nowcastPrecipType: raw.nowcastPrecipType,
    thunderstormCells: raw.thunderstormCells,
    sunshine: raw.sunshine
      ? {
          ...raw.sunshine,
          issuedAt: new Date(raw.sunshine.issuedAt),
          observedUntil: raw.sunshine.observedUntil ? new Date(raw.sunshine.observedUntil) : null,
          nowTime: raw.sunshine.nowTime ? new Date(raw.sunshine.nowTime) : null,
          possibleHourly: toFloat32(raw.sunshine.possibleHourly),
          possibleMinutely15: toFloat32(raw.sunshine.possibleMinutely15),
        }
      : undefined,
  } as WeatherData;
}
