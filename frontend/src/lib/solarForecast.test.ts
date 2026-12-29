import { describe, expect, it } from 'vitest';
import { averageModels, bestWindow, buildSunDays, combinePlanes, describePlanes, pvPlanes, type SunHour } from './solarForecast';

function hours(values: Record<number, number>): SunHour[] {
    return Array.from({ length: 24 }, (_, i) => ({ hour: i + 1, irradiance: values[i + 1] ?? 0, kw: null, measured: false }));
}

describe('bestWindow', () => {
    it('picks the strongest stretch and trims it to four hours', () => {
        // Run from 9 to 16 (values end at the hour), peaking 12–14.
        const day = hours({ 9: 320, 10: 450, 11: 600, 12: 750, 13: 800, 14: 700, 15: 500, 16: 310 });
        expect(bestWindow(day)).toEqual({ from: 10, to: 14, avg: (600 + 750 + 800 + 700) / 4 });
    });

    it('ignores a short spike when a stronger run exists', () => {
        const day = hours({ 8: 350, 12: 500, 13: 650, 14: 400 });
        expect(bestWindow(day)?.from).toBe(11);
    });

    it('returns null on a dull day', () => {
        expect(bestWindow(hours({ 12: 180, 13: 220 }))).toBeNull();
    });
});

describe('buildSunDays', () => {
    it('groups Open-Meteo hours into local days and estimates the yield', () => {
        const times: string[] = [];
        const values: number[] = [];
        for (const date of ['2026-06-01', '2026-06-02']) {
            for (let h = 0; h < 24; h++) {
                times.push(`${date}T${String(h).padStart(2, '0')}:00`);
                values.push(h >= 10 && h <= 15 ? 500 : 0); // 6 hours × 500 W/m² = 3 kWh/m²
            }
        }
        const days = buildSunDays(times, values, 10);
        expect(days.map((d) => d.date)).toEqual(['2026-06-01', '2026-06-02']);
        expect(days[0].irradiation).toBeCloseTo(3);
        expect(days[0].quality).toBe('sonnig');
        // 10 kWp × 3 kWh/m² × 0.8
        expect(days[0].kwh).toBeCloseTo(24);
        expect(days[0].window).toEqual({ from: 9, to: 13, avg: 500 });
    });
});

describe('averageModels', () => {
    it('averages the models that have a value and skips the ones that ended', () => {
        const hourly = {
            global_tilted_irradiance_icon_seamless: [100, 200, null],
            global_tilted_irradiance_ecmwf_ifs025: [300, null, null],
            global_tilted_irradiance_gfs_seamless: [999, 999, 999], // not asked for
        };
        expect(averageModels(hourly, 'global_tilted_irradiance', ['icon_seamless', 'ecmwf_ifs025', 'knmi_harmonie_arome_europe'])).toEqual([
            200, 200, null,
        ]);
    });
});

describe('buildSunDays with measured hours', () => {
    it('sums the measured part of today separately', () => {
        const times = Array.from({ length: 24 }, (_, h) => `2026-10-29T${String(h).padStart(2, '0')}:00`);
        const values = times.map((_, h) => (h >= 9 && h <= 16 ? 200 : 0));
        const measured = times.map((_, h) => h <= 12);
        const [day] = buildSunDays(times, values, 5, measured);
        // 09–12 Uhr gemessen: 4 × 200 W/m² = 0.8 kWh/m²; 5 kWp × 0.8 × 0.8
        expect(day.measuredIrradiation).toBeCloseTo(0.8);
        expect(day.measuredKwh).toBeCloseTo(3.2);
        expect(day.measuredUntil).toBe(12);
        expect(day.hours.find((h) => h.hour === 13)?.measured).toBe(false);
    });

    it('has no measured part without measurements', () => {
        const times = Array.from({ length: 24 }, (_, h) => `2026-10-30T${String(h).padStart(2, '0')}:00`);
        const [day] = buildSunDays(times, times.map(() => 100), null);
        expect(day.measuredKwh).toBeNull();
        expect(day.measuredUntil).toBeNull();
    });
});

describe('pvPlanes', () => {
    it('defaults to a south roof at 35°', () => {
        expect(pvPlanes(null, null)).toEqual([{ azimuth: 0, tilt: 35, share: 1 }]);
    });

    it('splits an east-west system into two halves', () => {
        expect(pvPlanes('EW', 20)).toEqual([
            { azimuth: -90, tilt: 20, share: 0.5 },
            { azimuth: 90, tilt: 20, share: 0.5 },
        ]);
    });

    it('describes an unknown tilt as an assumption', () => {
        expect(describePlanes('EW', null)).toBe('Module Ost-West, Neigung 35° angenommen');
        expect(describePlanes('SW', 30)).toBe('Module Südwest, 30° Neigung');
    });
});

describe('combinePlanes', () => {
    it('weights each plane by its share of the modules', () => {
        const east = { share: 0.5, values: [400, 200, null] };
        const west = { share: 0.5, values: [100, 300, 0] };
        expect(combinePlanes([east, west])).toEqual([250, 250, 0]);
    });
});
