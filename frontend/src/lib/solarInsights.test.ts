import { describe, expect, it } from 'vitest';
import { solarInsights } from './solarInsights';
import type { ConsumptionMeter, SolarAnalysis, SolarBucket } from './consumptionService';

const meter = { feed_in_enabled: true, feed_in_tariff: 0.08, production_enabled: false } as ConsumptionMeter;

function month(m: number, feedIn: number, gridImport: number): SolarBucket {
    const mm = String(m).padStart(2, '0');
    const last = new Date(2026, m, 0).getDate();
    return { period_start: `2026-${mm}-01`, period_end: `2026-${mm}-${last}`, label: mm, feed_in: feedIn, grid_import: gridImport };
}

function analysis(extra: Partial<SolarAnalysis> = {}): SolarAnalysis {
    return {
        start_date: '2025-11-01',
        end_date: '2026-10-28',
        reading_count: 12,
        buckets: [],
        trailing_12: [month(3, 80, 300), month(5, 400, 150), month(6, 450, 140), month(7, 480, 130), month(8, 390, 150), month(10, 60, 280)],
        projection: { method: 'measured', basis_days: 365, coverage: 1, confidence: 0.9 },
        ...extra,
    };
}

const today = new Date(2026, 9, 28);

describe('solarInsights', () => {
    it('names the surplus months and suggests shifting loads', () => {
        const surplus = solarInsights(analysis(), meter, today).find((i) => i.id === 'surplus');
        expect(surplus?.title).toBe('4 Monate mit Überschuss');
        expect(surplus?.text).toContain('Mai, Juni und Juli');
    });

    it('sizes a battery from the summer overlap', () => {
        const battery = solarInsights(analysis(), meter, today).find((i) => i.id === 'battery');
        // Summer: 1720 kWh fed in, 570 kWh bought over 123 days → min ≈ 4.6/day → 4,5 kWh
        expect(battery?.text).toContain('etwa 4,5 kWh');
    });

    it('prices the shift potential with the tariff gap', () => {
        const shift = solarInsights(analysis({ shift_potential: 120, shift_potential_value: 28.8, import_price: 0.32, feed_in_tariff: 0.08 }), meter, today).find(
            (i) => i.id === 'shift',
        );
        expect(shift?.text).toContain('120 kWh');
        expect(shift?.text).toContain('24 ct');
    });

    it('asks for the feed-in tariff when it is missing', () => {
        const ids = solarInsights(analysis(), { ...meter, feed_in_tariff: null }, today).map((i) => i.id);
        expect(ids).toContain('tariff');
    });
});
