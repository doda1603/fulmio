// Sun forecast for the solar tab: when will the PV system deliver enough
// to run big appliances on solar power? Uses Open-Meteo's hourly global
// tilted irradiance (W/m²) on the module planes the meter is set up with —
// south at 35°, a typical roof, when nothing is set. The forecast is the mean
// of six European models; today's past hours are the satellite measurement.
import { t } from '@lingui/core/macro';

/** Where the modules face; EW is a split system, half east and half west. */
export type PvOrientation = 'S' | 'SE' | 'SW' | 'E' | 'W' | 'EW';

export const PV_ORIENTATIONS: PvOrientation[] = ['S', 'SE', 'SW', 'E', 'W', 'EW'];

export const PV_ORIENTATION_LABELS: Record<PvOrientation, string> = {
    S: t`Süd`,
    SE: t`Südost`,
    SW: t`Südwest`,
    E: t`Ost`,
    W: t`West`,
    EW: t`Ost-West`,
};

/** Tilt assumed when it isn't known — a typical pitched roof. It matters far less than the orientation. */
export const DEFAULT_TILT = 35;

/** Open-Meteo's azimuth convention: 0° south, -90° east, 90° west. */
const AZIMUTH: Record<Exclude<PvOrientation, 'EW'>, number> = { S: 0, SE: -45, SW: 45, E: -90, W: 90 };

export interface PvPlane {
    azimuth: number;
    tilt: number;
    /** Share of the installed power on this plane. */
    share: number;
}

export function pvPlanes(orientation: PvOrientation | null | undefined, tilt: number | null | undefined): PvPlane[] {
    const t = tilt ?? DEFAULT_TILT;
    if (orientation === 'EW') {
        return [
            { azimuth: AZIMUTH.E, tilt: t, share: 0.5 },
            { azimuth: AZIMUTH.W, tilt: t, share: 0.5 },
        ];
    }
    return [{ azimuth: AZIMUTH[orientation ?? 'S'], tilt: t, share: 1 }];
}

/** "Ost-West, 30° Neigung" — for the forecast's source line. */
export function describePlanes(orientation: PvOrientation | null | undefined, tilt: number | null | undefined): string {
    const dir = PV_ORIENTATION_LABELS[orientation ?? 'S'];
    return tilt != null ? t`Module ${dir}, ${tilt}° Neigung` : t`Module ${dir}, Neigung ${DEFAULT_TILT}° angenommen`;
}

/**
 * Irradiance the system as a whole sees: each plane's values weighted by
 * its share of the modules, so the kW estimate stays peakKw × irradiance.
 */
export function combinePlanes(series: { share: number; values: (number | null)[] }[]): number[] {
    const length = Math.max(0, ...series.map((s) => s.values.length));
    return Array.from({ length }, (_, i) => series.reduce((sum, s) => sum + s.share * Math.max(0, s.values[i] ?? 0), 0));
}

export interface SunHour {
    /** Local hour the value ends at; Open-Meteo radiation is the mean of the preceding hour. */
    hour: number;
    irradiance: number;
    /** Estimated PV output in kW, when the system size is known. */
    kw: number | null;
    /** Satellite measurement instead of forecast. */
    measured: boolean;
}

export interface SunWindow {
    from: number; // hour the window starts, e.g. 11 → "11 Uhr"
    to: number; // hour it ends
    avg: number; // mean irradiance W/m²
}

export type SunQuality = 'sehr sonnig' | 'sonnig' | 'wechselhaft' | 'trüb';

export interface SunDay {
    date: string;
    hours: SunHour[];
    /** Irradiation on the panel plane, kWh/m². */
    irradiation: number;
    kwh: number | null;
    quality: SunQuality;
    window: SunWindow | null;
    /** Measured part of the day: irradiation (kWh/m²), yield and the hour it reaches. */
    measuredIrradiation: number;
    measuredKwh: number | null;
    measuredUntil: number | null;
}

/** Share of the nominal output a real system delivers (inverter, heat, cabling). */
const PERFORMANCE_RATIO = 0.8;
/** Below this irradiance a typical roof system covers little more than the base load. */
export const USEFUL_IRRADIANCE = 300;

export const SUN_QUALITY_LABELS: Record<SunQuality, string> = {
    'sehr sonnig': t`sehr sonnig`,
    sonnig: t`sonnig`,
    wechselhaft: t`wechselhaft`,
    trüb: t`trüb`,
};

export function sunQuality(irradiation: number): SunQuality {
    if (irradiation >= 4.5) return 'sehr sonnig';
    if (irradiation >= 2.5) return 'sonnig';
    if (irradiation >= 1) return 'wechselhaft';
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a key, its text is in SUN_QUALITY_LABELS
    return 'trüb';
}

/**
 * The best stretch of the day for flexible consumers: among the runs of
 * consecutive hours at or above the threshold, the strongest one, trimmed
 * to its best `maxHours` so the advice stays specific ("11–14 Uhr", not
 * "8–18 Uhr").
 */
export function bestWindow(hours: SunHour[], threshold = USEFUL_IRRADIANCE, maxHours = 4): SunWindow | null {
    let best: { start: number; end: number; sum: number } | null = null;
    let i = 0;
    while (i < hours.length) {
        if (hours[i].irradiance < threshold) {
            i++;
            continue;
        }
        let j = i;
        while (j + 1 < hours.length && hours[j + 1].irradiance >= threshold) j++;
        // Best sub-window of at most maxHours inside the run [i, j].
        const len = Math.min(maxHours, j - i + 1);
        for (let s = i; s + len - 1 <= j; s++) {
            let sum = 0;
            for (let k = s; k < s + len; k++) sum += hours[k].irradiance;
            if (!best || sum > best.sum) best = { start: s, end: s + len - 1, sum };
        }
        i = j + 1;
    }
    if (!best) return null;
    return {
        from: hours[best.start].hour - 1,
        to: hours[best.end].hour,
        avg: best.sum / (best.end - best.start + 1),
    };
}

export function buildSunDays(
    times: string[],
    irradiance: (number | null)[],
    peakKw: number | null,
    measured: boolean[] = [],
): SunDay[] {
    const byDate = new Map<string, SunHour[]>();
    const yieldOf = (irr: number) => (peakKw != null ? peakKw * irr * PERFORMANCE_RATIO : null);
    times.forEach((t, idx) => {
        const date = t.slice(0, 10);
        const hour = Number(t.slice(11, 13)) || 24; // "…T00:00" closes the previous day's last hour
        const key = hour === 24 ? previousDate(date) : date;
        const value = Math.max(0, irradiance[idx] ?? 0);
        const list = byDate.get(key) ?? [];
        list.push({ hour, irradiance: value, kw: peakKw != null ? (peakKw * value * PERFORMANCE_RATIO) / 1000 : null, measured: !!measured[idx] });
        byDate.set(key, list);
    });

    return [...byDate.entries()]
        .filter(([, hours]) => hours.length >= 20)
        .map(([date, hours]) => {
            hours.sort((a, b) => a.hour - b.hour);
            const irradiation = hours.reduce((sum, h) => sum + h.irradiance, 0) / 1000;
            const measuredHours = hours.filter((h) => h.measured);
            const measuredIrradiation = measuredHours.reduce((sum, h) => sum + h.irradiance, 0) / 1000;
            return {
                date,
                hours,
                irradiation,
                kwh: yieldOf(irradiation),
                quality: sunQuality(irradiation),
                window: bestWindow(hours),
                measuredIrradiation,
                measuredKwh: measuredHours.length > 0 ? yieldOf(measuredIrradiation) : null,
                measuredUntil: measuredHours.length > 0 ? measuredHours[measuredHours.length - 1].hour : null,
            };
        });
}

/**
 * Models averaged for the irradiance. Against satellite measurements (8 German
 * cities, Sep–Oct 2026) their mean missed the daily irradiation by 14.6 %,
 * ICON alone (Open-Meteo's best_match here) by 17.8 %. The HARMONIE runs end
 * after about 2.5 days, AROME/ARPEGE after 4; later hours average the rest.
 */
export const IRRADIANCE_MODELS = [
    'icon_seamless',
    'meteofrance_seamless',
    'knmi_harmonie_arome_europe',
    'dmi_harmonie_arome_europe',
    'ukmo_seamless',
    'ecmwf_ifs025',
];

/** Hourly mean over the models that have a value; null where none has. */
export function averageModels(hourly: Record<string, unknown>, variable: string, models: string[]): (number | null)[] {
    const series = models
        .map((m) => hourly[`${variable}_${m}`])
        .filter((v): v is (number | null)[] => Array.isArray(v));
    const length = Math.max(0, ...series.map((v) => v.length));
    return Array.from({ length }, (_, i) => {
        let sum = 0;
        let n = 0;
        for (const v of series) {
            const x = v[i];
            if (typeof x === 'number' && Number.isFinite(x)) {
                sum += x;
                n++;
            }
        }
        return n > 0 ? sum / n : null;
    });
}

function previousDate(date: string): string {
    const d = new Date(date + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function fetchSunForecast(
    latitude: number,
    longitude: number,
    peakKw: number | null,
    orientation: PvOrientation | null = null,
    tilt: number | null = null,
): Promise<SunDay[]> {
    // Open-Meteo takes one plane per request, so a split system needs one each.
    const planes = pvPlanes(orientation, tilt);
    const responses = await Promise.all(
        planes.map(async (plane) => {
            const params = new URLSearchParams({
                latitude: latitude.toFixed(3),
                longitude: longitude.toFixed(3),
                hourly: 'global_tilted_irradiance',
                tilt: String(plane.tilt),
                azimuth: String(plane.azimuth),
                forecast_days: '4',
                timezone: 'auto',
                models: IRRADIANCE_MODELS.join(','),
            });
            const [res, measured] = await Promise.all([
                fetch(`https://api.open-meteo.com/v1/forecast?${params}`),
                fetchMeasuredTilted(latitude, longitude, plane),
            ]);
            if (!res.ok) throw new Error(t`Sonnenprognose nicht verfügbar (HTTP ${res.status})`);
            const data = await res.json();
            const hourly = (data?.hourly ?? {}) as Record<string, unknown>;
            return {
                share: plane.share,
                times: (hourly.time ?? []) as string[],
                values: averageModels(hourly, 'global_tilted_irradiance', IRRADIANCE_MODELS),
                measured,
            };
        }),
    );
    const times = responses[0].times;
    const forecast = combinePlanes(responses);
    // Measured hours replace the forecast only where every plane has a measurement.
    const isMeasured = times.map((t) => responses.every((r) => r.measured.has(t)));
    const measured = combinePlanes(responses.map((r) => ({ share: r.share, values: times.map((t) => r.measured.get(t) ?? null) })));
    const irradiance = forecast.map((v, i) => (isMeasured[i] ? measured[i] : v));
    return buildSunDays(times, irradiance, peakKw, isMeasured).slice(0, 3);
}

/**
 * Today's measured irradiance on the plane (DWD/EUMETSAT MTG satellite, about
 * 20 minutes behind), keyed by Open-Meteo's local hour string. Empty on any
 * failure or outside the satellite's area: the forecast then stands alone.
 */
async function fetchMeasuredTilted(latitude: number, longitude: number, plane: PvPlane): Promise<Map<string, number>> {
    const params = new URLSearchParams({
        latitude: latitude.toFixed(3),
        longitude: longitude.toFixed(3),
        hourly: 'global_tilted_irradiance',
        tilt: String(plane.tilt),
        azimuth: String(plane.azimuth),
        models: 'dwd_sis_europe_africa_v4',
        forecast_days: '1',
        timezone: 'auto',
    });
    const out = new Map<string, number>();
    try {
        const res = await fetch(`https://satellite-api.open-meteo.com/v1/archive?${params}`);
        if (!res.ok) return out;
        const data = await res.json();
        const times = (data?.hourly?.time ?? []) as string[];
        const values = (data?.hourly?.global_tilted_irradiance ?? []) as (number | null)[];
        times.forEach((t, i) => {
            const v = values[i];
            if (typeof v === 'number' && Number.isFinite(v)) out.set(t, v);
        });
    } catch {
        // forecast only
    }
    return out;
}
