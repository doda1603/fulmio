import type { ConsumptionMeter, SolarAnalysis, SolarBucket } from './consumptionService';
import { fmtCent, fmtEuro, fmtNum, fmtPct } from './consumptionFormat';

export interface SolarInsight {
    id: string;
    icon: string;
    title: string;
    text: string;
    tone: 'tip' | 'info' | 'good' | 'warn';
}

const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

function monthName(b: SolarBucket): string {
    return MONTH_NAMES[Number(b.period_start.slice(5, 7)) - 1];
}

function bucketDays(b: SolarBucket): number {
    const start = new Date(b.period_start + 'T12:00:00');
    const end = new Date(b.period_end + 'T12:00:00');
    return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

function joinNames(names: string[]): string {
    if (names.length <= 1) return names[0] ?? '';
    return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`;
}

/**
 * Turns a solar analysis into a short list of plain-language findings:
 * where solar energy goes to waste and what to shift, in order of
 * usefulness. Pure, so it can be tested without the UI.
 */
export function solarInsights(a: SolarAnalysis, meter: ConsumptionMeter, today = new Date()): SolarInsight[] {
    const insights: SolarInsight[] = [];
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    // Only months that are over and fully measured feed the seasonal tips.
    const months = a.trailing_12.filter(
        (b) => b.period_end < todayStr && b.feed_in != null && b.grid_import != null,
    );

    const surplus = months
        .filter((b) => (b.feed_in ?? 0) > (b.grid_import ?? 0) && (b.feed_in ?? 0) > 0)
        .sort((x, y) => (y.feed_in ?? 0) - (x.feed_in ?? 0));
    if (surplus.length > 0) {
        const top = surplus.slice(0, 3).sort((x, y) => x.period_start.localeCompare(y.period_start));
        insights.push({
            id: 'surplus',
            icon: '☀️',
            title: `${surplus.length} ${surplus.length === 1 ? 'Monat' : 'Monate'} mit Überschuss`,
            text:
                `Vor allem im ${joinNames(top.map(monthName))} hast du mehr Strom eingespeist als zugekauft. ` +
                'Lege in dieser Zeit Waschmaschine, Trockner, Spülmaschine oder das Laden des E-Autos in die ' +
                'sonnigen Mittagsstunden (etwa 11–15 Uhr) – am einfachsten per Startzeitvorwahl.',
            tone: 'tip',
        });
    }

    if (a.shift_potential != null && a.shift_potential >= 1) {
        const gain = a.import_price != null ? a.import_price - (a.feed_in_tariff ?? 0) : null;
        const avgInterval = a.reading_count > 1 ? (new Date(a.end_date).getTime() - new Date(a.start_date).getTime()) / 86_400_000 / a.reading_count : null;
        let text =
            `Bis zu ${fmtNum(a.shift_potential, 0)} kWh hast du im gewählten Zeitraum eingespeist und zwischen denselben ` +
            'Ablesungen wieder aus dem Netz gekauft.';
        if (a.shift_potential_value != null && gain != null) {
            text += ` Selbst genutzt wären das rund ${fmtEuro(a.shift_potential_value)} – jede eigene kWh ist dir ${fmtCent(gain)} mehr wert als eine eingespeiste.`;
        }
        if (avgInterval != null && avgInterval > 3) {
            text += ' Liest du öfter ab (ideal: täglich), wird diese Obergrenze deutlich genauer.';
        }
        insights.push({ id: 'shift', icon: '🔁', title: 'Verschiebepotenzial', text, tone: 'info' });
    }

    const summer = months.filter((b) => {
        const m = Number(b.period_start.slice(5, 7));
        return m >= 5 && m <= 8;
    });
    if (summer.length >= 2) {
        const days = summer.reduce((sum, b) => sum + bucketDays(b), 0);
        const feedDaily = summer.reduce((sum, b) => sum + (b.feed_in ?? 0), 0) / days;
        const importDaily = summer.reduce((sum, b) => sum + (b.grid_import ?? 0), 0) / days;
        const usable = Math.min(feedDaily, importDaily);
        if (usable >= 1.5) {
            insights.push({
                id: 'battery',
                icon: '🔋',
                title: 'Speicher-Orientierung',
                text:
                    `Im Sommer speist du im Schnitt ${fmtNum(feedDaily)} kWh pro Tag ein und kaufst ${fmtNum(importDaily)} kWh zu. ` +
                    `Ein Speicher mit etwa ${fmtNum(Math.round(usable * 2) / 2)} kWh nutzbarer Kapazität könnte einen großen Teil ` +
                    'davon in den Abend retten. Grobe Orientierung, keine Kaufempfehlung.',
                tone: 'info',
            });
        }
    }

    if (a.self_consumption_rate != null) {
        const rate = a.self_consumption_rate;
        insights.push({
            id: 'self',
            icon: rate >= 0.5 ? '🌿' : '🏠',
            title: `Eigenverbrauchsquote ${fmtPct(rate)}`,
            text:
                rate >= 0.5
                    ? 'Mehr als die Hälfte deines Solarstroms nutzt du selbst – sehr gut. Ohne Speicher sind 25–35 % üblich.'
                    : `Du nutzt ${fmtPct(rate)} deines Solarstroms selbst, der Rest geht ins Netz. Ohne Speicher sind 25–35 % üblich, mit Speicher 50–70 %.`,
            tone: rate >= 0.5 ? 'good' : 'info',
        });
    }

    if (a.previous_year_feed_in != null && a.previous_year_feed_in > 0 && a.feed_in_total != null) {
        const change = (a.feed_in_total - a.previous_year_feed_in) / a.previous_year_feed_in;
        if (Math.abs(change) >= 0.1) {
            const more = change > 0;
            insights.push({
                id: 'yoy',
                icon: more ? '📈' : '📉',
                title: `${more ? '+' : '−'}${fmtPct(Math.abs(change))} ggü. Vorjahr`,
                text: more
                    ? `Im selben Zeitraum des Vorjahres hast du ${fmtNum(a.previous_year_feed_in, 0)} kWh eingespeist. Mehr Sonne – oder weniger Eigenverbrauch?`
                    : `Im selben Zeitraum des Vorjahres waren es ${fmtNum(a.previous_year_feed_in, 0)} kWh. Entweder nutzt du mehr selbst – oder Wetter, Verschmutzung, Verschattung oder ein Wechselrichter-Fehler bremsen die Anlage.`,
                tone: more || a.self_consumption_rate != null ? 'info' : 'warn',
            });
        }
    }

    if (meter.feed_in_tariff == null) {
        insights.push({
            id: 'tariff',
            icon: '💶',
            title: 'Einspeisevergütung fehlt',
            text: 'Hinterlege deine Vergütung pro kWh (steht im Netzbetreiber-Schreiben, z.B. 7,94 ct), dann siehst du Erlöse und den Wert des Eigenverbrauchs.',
            tone: 'info',
        });
    }

    return insights;
}
