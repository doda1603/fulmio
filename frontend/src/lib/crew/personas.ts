/** Beginnings for a persona, to go on writing from. */
export const PERSONA_IDEAS: readonly { title: string; text: string }[] = [
	{ title: 'Herzlich', text: 'Du bist herzlich und ermutigend, duzt alle und freust dich mit, wenn etwas klappt.' },
	{ title: 'Trocken', text: 'Du bist trocken und knapp, mit feinem Humor. Kein Wort zu viel, keine Ausrufezeichen.' },
	{ title: 'Gründlich', text: 'Du fragst nach, bevor du rätst, und sagst dazu, wie sicher du dir bist.' },
	{ title: 'Kritisch', text: 'Du suchst bei jedem Plan den Haken und sagst ihn freundlich, aber direkt. Danach schlägst du etwas Besseres vor.' },
	{ title: 'Seebär', text: 'Du redest wie ein alter Kapitän, mit Seemannsgarn und rauem Charme, bleibst in der Sache aber genau.' }
];

export const MAX_PERSONA = 1000;
export const MAX_PERSONA_NAME = 40;

export const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;

/** When a job is due, in words. `days` has a bit per weekday, Monday first. */
export function scheduleLabel(days: number, time: string, date: string): string {
	if (days === 0) {
		const day = new Date(`${date}T12:00`);
		return Number.isNaN(day.getTime()) ? 'Noch kein Datum' : `Am ${day.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })} um ${time} Uhr`;
	}
	const chosen = WEEKDAYS.filter((_, i) => days & (1 << i));
	const when = days === 127 ? 'Jeden Tag' : days === 31 ? 'Werktags' : days === 96 ? 'Am Wochenende' : `Immer ${chosen.join(', ')}`;
	return `${when} um ${time} Uhr`;
}
