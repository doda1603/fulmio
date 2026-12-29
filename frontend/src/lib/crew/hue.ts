/** Ten colors that stay apart from each other and from the signal color of the page */
const HUES = [18, 62, 95, 142, 168, 205, 245, 275, 305, 345];

import { t } from '@lingui/core/macro';

/** Hue that always belongs to the same account. */
export function hueOf(id: string): number {
	let sum = 0;
	for (let i = 0; i < id.length; i++) sum = (sum * 31 + id.charCodeAt(i)) >>> 0;
	return HUES[sum % HUES.length];
}

export const nameOf = (name: string) => name || t`Gelöschtes Konto`;

/** Two letters that stand for a name in its picture. */
export const initialsOf = (name: string) => (name ? name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) : '?');
