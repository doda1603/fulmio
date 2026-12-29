// Formatting and input helpers shared by the Verbrauchstracker views.
import { plural, t } from '@lingui/core/macro';
import { decimalMark } from './i18n/format';
import { locale } from './i18n/language';

export function fmtNum(v: number | null | undefined, digits = 1): string {
    if (v == null || !Number.isFinite(v)) return '–';
    return v.toLocaleString(locale, { maximumFractionDigits: digits });
}

/** Compact for tight spots: 1.234 → "1,2 Tsd." only from 10.000 up. */
export function fmtCompact(v: number | null | undefined): string {
    if (v == null || !Number.isFinite(v)) return '–';
    if (Math.abs(v) >= 10_000) {
        return v.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 });
    }
    return v.toLocaleString(locale, { maximumFractionDigits: Math.abs(v) < 10 ? 1 : 0 });
}

export function fmtEuro(v: number | null | undefined, digits = 0): string {
    if (v == null || !Number.isFinite(v)) return '–';
    return v.toLocaleString(locale, {
        style: 'currency',
        currency: 'EUR',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

/** Whole euros, compact from 10.000 on: "12,5 Tsd. €". */
export function fmtEuroShort(v: number): string {
    if (!Number.isFinite(v)) return '–';
    if (Math.abs(v) >= 10_000) {
        return t`${v.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 })} €`;
    }
    return t`${Math.round(v).toLocaleString(locale)} €`;
}

export function fmtPct(v: number | null | undefined, digits = 0): string {
    if (v == null || !Number.isFinite(v)) return '–';
    return t`${(v * 100).toLocaleString(locale, { maximumFractionDigits: digits })} %`;
}

export function fmtCent(euroPerUnit: number | null | undefined): string {
    if (euroPerUnit == null) return '–';
    return `${(euroPerUnit * 100).toLocaleString(locale, { maximumFractionDigits: 2 })} ct`;
}

/**
 * Parses what people actually type into a meter field: "12345,6",
 * "12.345,6", "12345.6" or "12 345,6". Returns null for empty or
 * unparseable input. `mark` is the decimal sign of the language: "12.345" is
 * twelve thousand in German and a bit more than twelve in English.
 */
export function parseDecimal(raw: string | number | null | undefined, mark = decimalMark): number | null {
    if (raw == null) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    let s = raw.trim().replace(/[\s ']/g, '');
    if (!s) return null;
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma >= 0 && lastDot >= 0) {
        // Whichever comes last is the decimal separator.
        s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (/^\d{1,3}([.,]\d{3})+$/.test(s) && !s.includes(mark)) {
        // Only thousands groups, with the sign the language groups by.
        s = s.replace(/[.,]/g, '');
    } else if (lastComma >= 0) {
        s = s.replace(',', '.');
    }
    if (!/^-?\d*\.?\d+$/.test(s) && !/^-?\d+\.$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
}

/** Value for a text input showing a number the way the language writes it, without grouping. */
export function toInputValue(v: number | null | undefined): string {
    if (v == null) return '';
    return String(v).replace('.', decimalMark);
}

/** For an empty field: "z.B. 12,50" */
export function example(v: number, digits = 0): string {
    return t`z.B. ${v.toLocaleString(locale, { useGrouping: false, minimumFractionDigits: digits })}`;
}

export function dateOnly(raw: string): string {
    return raw.length > 10 ? raw.substring(0, 10) : raw;
}

function toLocalDate(raw: string): Date {
    return new Date(dateOnly(raw) + 'T12:00:00');
}

export function displayDate(raw: string, withYear = true): string {
    return toLocalDate(raw).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        ...(withYear ? { year: 'numeric' } : {}),
    });
}

/** Whole calendar days from raw date to today (0 = today). */
export function daysSince(raw: string, today = new Date()): number {
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
    return Math.round((t.getTime() - toLocalDate(raw).getTime()) / 86_400_000);
}

export function daysBetween(fromRaw: string, toRaw: string): number {
    return Math.round((toLocalDate(toRaw).getTime() - toLocalDate(fromRaw).getTime()) / 86_400_000);
}

export function relativeDay(raw: string, today = new Date()): string {
    const d = daysSince(raw, today);
    if (d <= 0) return d === 0 ? t`heute` : displayDate(raw);
    if (d === 1) return t`gestern`;
    if (d < 14) return t`vor ${d} Tagen`;
    if (d < 60) return t`vor ${Math.round(d / 7)} Wochen`;
    if (d < 365) return t`vor ${Math.round(d / 30.4)} Monaten`;
    return plural(Math.floor(d / 365), { one: 'vor über # Jahr', other: 'vor über # Jahren' });
}

/** A meter counts as overdue for a reading after this many days. */
export const STALE_READING_DAYS = 35;

const MONTHS: Record<string, string> = Object.fromEntries(
    // eslint-disable-next-line lingui/no-unlocalized-strings -- as the server writes them
    ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'].map((name, i) => [
        name,
        new Date(2026, i, 15).toLocaleDateString(locale, { month: 'short' }).slice(0, 3),
    ]),
);

/** The server names weeks and months in German: "KW 50", "Dez 26". */
export function periodLabel(label: string): string {
    const [first, ...rest] = label.split(' ');
    if (first === 'KW') return t`KW ${rest.join(' ')}`;
    return [MONTHS[first] ?? first, ...rest].join(' ');
}
