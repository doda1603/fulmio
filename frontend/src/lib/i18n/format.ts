import { t } from '@lingui/core/macro';
import { locale } from './language';

/** "14:05 Uhr" */
export function clockTime(at: Date, timeZone?: string): string {
	const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone });
	return t`${time} Uhr`;
}

/** "," or ".", for numbers in fields and texts that are not made by Intl */
export const decimalMark = new Intl.NumberFormat(locale).format(1.5).charAt(1);

/** "A", "A und B", "A, B und C" */
export const listOf = (items: readonly string[]): string => new Intl.ListFormat(locale).format(items);

/** "15 Uhr", for whole hours */
export const hourTime = (hour: number): string => t`${hour} Uhr`;

/** "40 %" */
export const percent = (value: number | string): string => t`${value} %`;

/** For the beginning of a sentence. German nouns begin that way anyhow, those of other languages do not. */
export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
