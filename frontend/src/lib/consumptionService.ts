import { t } from '@lingui/core/macro';
import { serverText, type Refusal } from './i18n/serverText';
import { config } from './config';
import { authService } from './authService';
import type { PvOrientation } from './solarForecast';
import { saveFile } from './ui/saveFile';

// ============================================================================
// Types
// ============================================================================

export type MeterType = 'electricity' | 'water' | 'gas' | 'heat' | 'other';

export const METER_TYPE_LABELS: Record<MeterType, string> = {
    electricity: t`Strom`,
    water: t`Wasser`,
    gas: t`Gas`,
    heat: t`Fernwärme`,
    other: t`Sonstiges`,
};

export const METER_TYPE_ICONS: Record<MeterType, string> = {
    electricity: '⚡',
    water: '💧',
    gas: '🔥',
    heat: '♨️',
    other: '📊',
};

export const METER_TYPE_UNITS: Record<MeterType, string> = {
    electricity: 'kWh',
    water: 'm³',
    gas: 'm³',
    heat: 'kWh',
    other: '',
};

export const METER_TYPE_COLORS: Record<MeterType, string> = {
    electricity: '#f59e0b',
    water: '#3b82f6',
    gas: '#f97316',
    heat: '#ef4444',
    other: '#8b5cf6',
};

export interface ConsumptionLocation {
    id: string;
    user_id: string;
    name: string;
    icon?: string | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
    meters?: ConsumptionMeter[];
}

export interface CreateLocationRequest {
    name: string;
    icon?: string | null;
}

export interface ConsumptionMeter {
    id: string;
    user_id: string;
    location_id: string;
    name: string;
    meter_type: MeterType;
    unit: string;
    meter_number?: string | null;
    price_per_unit?: number | null;
    base_fee_month?: number | null;
    target_per_year?: number | null;
    sort_order: number;
    archived: boolean;
    created_at: string;
    updated_at: string;
    // Solar: second register for the energy fed into the grid, optionally
    // plus the PV production counter. Never netted against consumption.
    feed_in_enabled: boolean;
    feed_in_tariff?: number | null; // €/kWh
    production_enabled: boolean;
    pv_peak_kw?: number | null;
    pv_orientation?: PvOrientation | null; // unset = south
    pv_tilt?: number | null; // degrees; unset = unknown
    location_name?: string;
    latest_value?: number | null;
    latest_date?: string | null;
    latest_feed_in?: number | null;
    latest_feed_in_date?: string | null;
    latest_production?: number | null;
    latest_production_date?: string | null;
}

export interface CreateMeterRequest {
    location_id: string;
    name: string;
    meter_type: MeterType;
    unit: string;
    meter_number?: string | null;
    price_per_unit?: number | null;
    base_fee_month?: number | null;
    target_per_year?: number | null;
    feed_in_enabled?: boolean;
    feed_in_tariff?: number | null;
    production_enabled?: boolean;
    pv_peak_kw?: number | null;
    pv_orientation?: PvOrientation | null;
    pv_tilt?: number | null;
}

export interface UpdateMeterRequest extends CreateMeterRequest {
    archived: boolean;
}

export interface ConsumptionReading {
    id: string;
    meter_id: string;
    user_id: string;
    reading_date: string;
    value: number;
    note?: string | null;
    feed_in_value?: number | null;
    production_value?: number | null;
    created_at: string;
    updated_at: string;
}

export interface CreateReadingRequest {
    reading_date: string;
    value: number;
    note?: string | null;
    feed_in_value?: number | null;
    production_value?: number | null;
}

export interface ConsumptionStats {
    start_date: string;
    end_date: string;
    first_value?: number | null;
    last_value?: number | null;
    total_usage?: number | null;
    daily_average?: number | null;
    reading_count: number;
    estimated_cost?: number | null;
}

export interface ConsumptionPrediction {
    daily_rate?: number | null;
    projected_month?: number | null;
    projected_year?: number | null;
    estimated_yearly_cost?: number | null;
    previous_year_usage?: number | null;
    year_over_year_change_pct?: number | null;
    confidence: number;
    anomaly_detected?: boolean;
    /** How far above its usual level the meter runs, in percent */
    anomaly_percent?: number | null;
    /** At a location: which meters stand out */
    anomaly_meters?: string[] | null;
    /** The same as a German sentence, all that answers from before December 2026 have */
    anomaly_message?: string | null;
}

export interface ConsumptionBucket {
    period_start: string;
    period_end: string;
    label: string;
    usage?: number | null;
    cost?: number | null;
    previous_year_usage?: number | null;
    /** Readings only cover the period up to this day (running period). */
    measured_until?: string | null;
}

export type BucketGranularity = 'month' | 'week';

export interface MeterPricePeriod {
    id: string;
    meter_id: string;
    valid_from: string;
    price_per_unit?: number | null;
    base_fee_month?: number | null;
    note?: string | null;
}

export interface CreatePricePeriodRequest {
    valid_from: string;
    price_per_unit?: number | null;
    base_fee_month?: number | null;
    note?: string | null;
}

export interface LocationSummary {
    location: ConsumptionLocation;
    by_type: Record<MeterType, ConsumptionStats>;
    prediction?: Partial<Record<MeterType, ConsumptionPrediction>>;
}

export interface ConsumptionPoint {
    date: string;
    value: number;
}

export interface SolarBucket {
    period_start: string;
    period_end: string;
    label: string;
    feed_in?: number | null;
    feed_in_forecast?: number | null;
    previous_year_feed_in?: number | null;
    grid_import?: number | null;
    production?: number | null;
    self_consumption?: number | null;
    shift_potential?: number | null;
}

export interface SolarProjection {
    method: 'measured' | 'seasonal' | 'none';
    annual_estimate?: number | null;
    year_to_date?: number | null;
    year_to_date_since?: string | null;
    year_to_date_revenue?: number | null;
    projected_year?: number | null;
    projected_year_revenue?: number | null;
    next_30_days?: number | null;
    previous_year_total?: number | null;
    basis_days: number;
    coverage: number;
    confidence: number;
    monthly_outlook?: SolarBucket[];
}

export interface SolarAnalysis {
    start_date: string;
    end_date: string;
    feed_in_total?: number | null;
    feed_in_daily_average?: number | null;
    feed_in_revenue?: number | null;
    previous_year_feed_in?: number | null;
    grid_import_total?: number | null;
    production_total?: number | null;
    self_consumption?: number | null;
    self_consumption_rate?: number | null;
    autarky_rate?: number | null;
    shift_potential?: number | null;
    shift_potential_value?: number | null;
    feed_in_tariff?: number | null;
    import_price?: number | null;
    reading_count: number;
    buckets: SolarBucket[];
    trailing_12: SolarBucket[];
    projection: SolarProjection;
}

export interface MeterOverview {
    meter: ConsumptionMeter;
    prediction?: ConsumptionPrediction | null;
    trend: ConsumptionBucket[];
    solar?: SolarProjection | null;
}

export interface ConsumptionDashboard {
    meter_count: number;
    location_count: number;
    latest_reading_at?: string | null;
    days_since_last?: number | null;
    monthly_estimated_cost?: number | null;
}

// ============================================================================
// API helpers
// ============================================================================

function headers(): Record<string, string> {
    const token = authService.getToken();
    return {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
}

async function refused(res: Response): Promise<Error> {
    const refusal = (await res.json().catch(() => null)) as Refusal | null;
    return new Error(serverText(refusal, t`Der Server antwortet gerade nicht richtig (HTTP ${res.status}).`));
}

async function apiGet<T>(path: string): Promise<T> {
    const res = await fetch(`${config.apiBaseUrl}/consumption${path}`, { headers: headers() });
    if (!res.ok) {
        throw await refused(res);
    }
    return res.json();
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${config.apiBaseUrl}/consumption${path}`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        throw await refused(res);
    }
    return res.json();
}

async function apiPut<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${config.apiBaseUrl}/consumption${path}`, {
        method: 'PUT',
        headers: headers(),
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        throw await refused(res);
    }
    return res.json();
}

async function apiDelete(path: string): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/consumption${path}`, {
        method: 'DELETE',
        headers: headers(),
    });
    if (!res.ok) {
        throw await refused(res);
    }
}

// The export endpoint needs the Authorization header, so a plain <a href>
// can't hit it directly — fetch it as a blob and trigger the save manually.
async function downloadCSV(path: string, filenameFallback: string): Promise<void> {
    const res = await fetch(`${config.apiBaseUrl}/consumption${path}`, { headers: headers() });
    if (!res.ok) {
        throw await refused(res);
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? filenameFallback;
    await saveFile(await res.blob(), filename);
}

// ============================================================================
// Locations
// ============================================================================

export function getLocations(): Promise<ConsumptionLocation[]> {
    return apiGet('/locations');
}

export function createLocation(req: CreateLocationRequest): Promise<ConsumptionLocation> {
    return apiPost('/locations', req);
}

export function updateLocation(id: string, req: CreateLocationRequest): Promise<ConsumptionLocation> {
    return apiPut(`/locations/${id}`, req);
}

export function deleteLocation(id: string): Promise<void> {
    return apiDelete(`/locations/${id}`);
}

export function getLocationSummary(id: string, start: string, end: string): Promise<LocationSummary> {
    return apiGet(`/locations/${id}/summary?start=${start}&end=${end}`);
}

export function getLocationSeries(
    id: string,
    meterType: MeterType,
    start: string,
    end: string,
): Promise<{ points: ConsumptionPoint[] }> {
    return apiGet(`/locations/${id}/series?meter_type=${meterType}&start=${start}&end=${end}`);
}

export function getLocationBreakdown(
    id: string,
    meterType: MeterType,
    start: string,
    end: string,
    granularity: BucketGranularity,
): Promise<{ buckets: ConsumptionBucket[] }> {
    return apiGet(`/locations/${id}/breakdown?meter_type=${meterType}&start=${start}&end=${end}&granularity=${granularity}`);
}

export function getLocationOverview(id: string): Promise<{ meters: MeterOverview[] }> {
    return apiGet(`/locations/${id}/overview`);
}

export function exportLocationCSV(id: string): Promise<void> {
    return downloadCSV(`/locations/${id}/export.csv`, 'verbrauch.csv');
}

// ============================================================================
// Meters
// ============================================================================

export function getMeters(includeArchived = false): Promise<ConsumptionMeter[]> {
    return apiGet(`/meters${includeArchived ? '?include_archived=true' : ''}`);
}

export function createMeter(req: CreateMeterRequest): Promise<ConsumptionMeter> {
    return apiPost('/meters', req);
}

export function updateMeter(id: string, req: UpdateMeterRequest): Promise<ConsumptionMeter> {
    return apiPut(`/meters/${id}`, req);
}

export function deleteMeter(id: string): Promise<void> {
    return apiDelete(`/meters/${id}`);
}

export function getMeterStats(id: string, start: string, end: string): Promise<ConsumptionStats> {
    return apiGet(`/meters/${id}/stats?start=${start}&end=${end}`);
}

export function getMeterPrediction(id: string): Promise<ConsumptionPrediction> {
    return apiGet(`/meters/${id}/prediction`);
}

export function getMeterBreakdown(
    id: string,
    start: string,
    end: string,
    granularity: BucketGranularity,
): Promise<{ buckets: ConsumptionBucket[] }> {
    return apiGet(`/meters/${id}/breakdown?start=${start}&end=${end}&granularity=${granularity}`);
}

export function getSolarAnalysis(
    id: string,
    start: string,
    end: string,
    granularity: BucketGranularity,
): Promise<SolarAnalysis> {
    return apiGet(`/meters/${id}/solar?start=${start}&end=${end}&granularity=${granularity}`);
}

export function exportMeterCSV(id: string): Promise<void> {
    return downloadCSV(`/meters/${id}/export.csv`, 'verbrauch.csv');
}

// ============================================================================
// Tariff history ("Preisverlauf")
// ============================================================================

export function getPricePeriods(meterId: string): Promise<MeterPricePeriod[]> {
    return apiGet(`/meters/${meterId}/prices`);
}

export function createPricePeriod(meterId: string, req: CreatePricePeriodRequest): Promise<MeterPricePeriod> {
    return apiPost(`/meters/${meterId}/prices`, req);
}

export function deletePricePeriod(meterId: string, priceId: string): Promise<void> {
    return apiDelete(`/meters/${meterId}/prices/${priceId}`);
}

// ============================================================================
// Readings
// ============================================================================

export function getReadings(meterId: string): Promise<{ readings: ConsumptionReading[]; count: number }> {
    return apiGet(`/meters/${meterId}/readings`);
}

export function createReading(meterId: string, req: CreateReadingRequest): Promise<ConsumptionReading> {
    return apiPost(`/meters/${meterId}/readings`, req);
}

export function updateReading(meterId: string, date: string, req: CreateReadingRequest): Promise<ConsumptionReading> {
    return apiPut(`/meters/${meterId}/readings/${date}`, req);
}

export function deleteReading(meterId: string, date: string): Promise<void> {
    return apiDelete(`/meters/${meterId}/readings/${date}`);
}

// ============================================================================
// Dashboard
// ============================================================================

export function getConsumptionDashboard(): Promise<ConsumptionDashboard> {
    return apiGet('/dashboard');
}

// ============================================================================
// Helpers
// ============================================================================

// Local calendar date — toISOString() would shift to UTC and hand out
// yesterday's date between midnight and 1–2 am in Germany.
export function formatDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayString(): string {
    return formatDate(new Date());
}

export type TimeRange = '30d' | '6m' | '1y' | 'all';

export function getDateRange(range: TimeRange): { start: string; end: string } {
    const now = new Date();
    const end = formatDate(now);
    let start: Date;

    switch (range) {
        case '30d':
            start = new Date(now);
            start.setDate(start.getDate() - 30);
            break;
        case '6m':
            start = new Date(now);
            start.setMonth(start.getMonth() - 6);
            break;
        case '1y':
            start = new Date(now);
            start.setFullYear(start.getFullYear() - 1);
            break;
        case 'all':
            start = new Date(2015, 0, 1);
            break;
    }

    return { start: formatDate(start), end };
}

// A specific calendar month, as produced by <input type="month"> ("YYYY-MM").
export function getMonthRange(monthValue: string): { start: string; end: string } {
    const [y, m] = monthValue.split('-').map(Number);
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0);
    return { start: formatDate(start), end: formatDate(end) };
}

export function currentMonthValue(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// A specific ISO-8601 week, as produced by <input type="week"> ("YYYY-Www").
export function getWeekRange(weekValue: string): { start: string; end: string } {
    const [yStr, wStr] = weekValue.split('-W');
    const year = Number(yStr);
    const week = Number(wStr);
    const simple = new Date(year, 0, 1 + (week - 1) * 7);
    const dow = simple.getDay() || 7;
    const monday = new Date(simple);
    monday.setDate(simple.getDate() - dow + 1);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { start: formatDate(monday), end: formatDate(sunday) };
}

export function currentWeekValue(): string {
    const d = new Date();
    const dow = d.getDay() || 7;
    const thursday = new Date(d);
    thursday.setDate(d.getDate() - dow + 4);
    const yearStart = new Date(thursday.getFullYear(), 0, 1);
    const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${thursday.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

export type RangeMode = TimeRange | 'month' | 'week';

export function resolveRange(
    mode: RangeMode,
    monthValue: string,
    weekValue: string,
): { start: string; end: string } {
    if (mode === 'month') return getMonthRange(monthValue);
    if (mode === 'week') return getWeekRange(weekValue);
    return getDateRange(mode);
}
