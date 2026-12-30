import { locale } from '../i18n/language';
import type { IconName } from '../icons/glyphs';
import { isRecording, type Recording } from './recording';

/** Attachments that are not shown as pictures. The same limits as on the server (models/crew.go). */
export const MAX_FILES = 6;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Base and ending apart, so that a long name can lose its middle but never its ending. */
export function splitName(name: string): { base: string; ending: string } {
	const dot = name.lastIndexOf('.');
	return dot > 0 && name.length - dot <= 12 ? { base: name.slice(0, dot), ending: name.slice(dot) } : { base: name, ending: '' };
}

const endingOf = (name: string) => splitName(name).ending.slice(1).toLowerCase();

export function sizeLabel(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString(locale, { maximumFractionDigits: 2 })} GB`;
	return `${(bytes / 1024 / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
}

/** What the browser can play by itself. The type is needed for the player, it never decides about more than that. */
const PLAYABLE: Record<string, string> = {
	mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
	mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac'
};

export interface Shown {
	kind: 'pdf' | 'video' | 'audio' | 'other';
	/** Type for the copy in memory. Everything else stays a mere file. */
	type: string;
}

type Named = { name: string; mime: string } & Partial<Recording>;

/** Only the server says that something is a PDF, and that a recording is one: it has looked inside. */
export function shownAs(file: Named): Shown {
	if (isRecording(file)) return { kind: 'audio', type: endingOf(file.name) === 'webm' ? 'audio/webm' : 'audio/mp4' };
	if (file.mime === 'application/pdf') return { kind: 'pdf', type: file.mime };
	const type = PLAYABLE[endingOf(file.name)];
	return type ? { kind: type.startsWith('video') ? 'video' : 'audio', type } : { kind: 'other', type: 'application/octet-stream' };
}

const ICONS: [IconName, string][] = [
	['file-zip', 'zip rar 7z gz tar'],
	['file-xls', 'xls xlsx ods csv numbers'],
	['file-text', 'txt md rtf doc docx odt pages'],
	['file-code', 'js ts json xml html css py go sh sql yml yaml']
];

export function iconOf(file: Named): IconName {
	if (isRecording(file)) return 'microphone';
	const { kind } = shownAs(file);
	if (kind !== 'other') return `file-${kind}`;
	const ending = endingOf(file.name);
	return ICONS.find(([, endings]) => endings.split(' ').includes(ending))?.[0] ?? 'file';
}

/** Files that do something when they are opened. */
const RISKY = new Set(
	'exe msi bat cmd com scr ps1 vbs js jse wsf hta jar apk dmg pkg app command sh lnk iso reg dll html htm svg xhtml docm xlsm pptm'.split(' ')
);

export const isRisky = (name: string) => RISKY.has(endingOf(name));
