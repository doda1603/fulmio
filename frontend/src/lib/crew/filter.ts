import { t } from '@lingui/core/macro';
import type { CrewChannel } from './types';

/** What an account does not want to see without being asked. The words are on the server (models/crew_words.txt). */
export interface CrewFilter {
	texts: boolean;
	/** Whose pictures are covered until somebody taps them */
	pictures: 'strangers' | 'all' | 'none';
}

export const DEFAULT_FILTER: CrewFilter = { texts: true, pictures: 'strangers' };

export const VEILED = t`Vom Filter verdeckt`;

type Place = Pick<CrewChannel, 'kind' | 'stranger' | 'show_pictures'>;

/** Whether pictures of others lie covered in a channel. Strangers can only be met between two people, everywhere else somebody has joined. */
export function coversPictures(filter: CrewFilter, channel: Place): boolean {
	if (channel.show_pictures || filter.pictures === 'none') return false;
	return filter.pictures === 'all' || (channel.kind === 'direct' && !!channel.stranger);
}

/** What holds, in a line below the button that leads there */
export function filterLine({ texts, pictures }: CrewFilter): string {
	if (pictures === 'all') return texts ? t`Verdeckt anstößige Texte und alle Bilder` : t`Verdeckt alle Bilder`;
	if (pictures === 'strangers') return texts ? t`Verdeckt anstößige Texte und Bilder von Fremden` : t`Verdeckt Bilder von Fremden`;
	return texts ? t`Verdeckt anstößige Texte` : t`Aus`;
}

/** Entries of a list, one for each line */
export const linesOf = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean))];
