import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';

/** Beginnings for a persona, to go on writing from. */
export const PERSONA_IDEAS: readonly { title: string; text: string }[] = [
	{ title: t`Herzlich`, text: t`Du bist herzlich und ermutigend, duzt alle und freust dich mit, wenn etwas klappt.` },
	{ title: t`Trocken`, text: t`Du bist trocken und knapp, mit feinem Humor. Kein Wort zu viel, keine Ausrufezeichen.` },
	{ title: t`Gründlich`, text: t`Du fragst nach, bevor du rätst, und sagst dazu, wie sicher du dir bist.` },
	{ title: t`Kritisch`, text: t`Du suchst bei jedem Plan den Haken und sagst ihn freundlich, aber direkt. Danach schlägst du etwas Besseres vor.` },
	{ title: t`Seebär`, text: t`Du redest wie ein alter Kapitän, mit Seemannsgarn und rauem Charme, bleibst in der Sache aber genau.` }
];

export const MAX_PERSONA = 1000;
export const MAX_PERSONA_NAME = 40;

const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
/** Mo, Di, Mi … A week that began on a Monday */
export const WEEKDAYS: readonly string[] = [1, 2, 3, 4, 5, 6, 7].map((day) => weekday.format(new Date(2024, 0, day)));

/** When a job is due, in words. `days` has a bit per weekday, Monday first. */
export function scheduleLabel(days: number, time: string, date: string): string {
	if (days === 0) {
		const day = new Date(`${date}T12:00`);
		return Number.isNaN(day.getTime()) ? t`Noch kein Datum` : t`Am ${day.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })} um ${time} Uhr`;
	}
	const chosen = WEEKDAYS.filter((_, i) => days & (1 << i));
	if (days === 127) return t`Jeden Tag um ${time} Uhr`;
	if (days === 31) return t`Werktags um ${time} Uhr`;
	if (days === 96) return t`Am Wochenende um ${time} Uhr`;
	return t`Immer ${chosen.join(', ')} um ${time} Uhr`;
}
