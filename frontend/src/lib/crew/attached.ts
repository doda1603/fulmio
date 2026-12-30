import { t } from '@lingui/core/macro';
import { sizeLabel } from './files';
import { isRecording, lengthLabel, type Recording } from './recording';

/** What stands on attachments. Apart from files.ts: the dashboard needs that one too, and has no texts of Crew. */

/** What stands on it. Voice messages have a name too, for saving them and for older apps. */
export const titleOf = (file: { name: string } & Partial<Recording>) => (isRecording(file) ? t`Sprachnachricht` : file.name);

/** A message without a text, in a quote */
export const attachedTo = (reply: { has_images: boolean; has_files?: boolean; has_voice?: boolean }) =>
	reply.has_images ? t`Bild` : reply.has_voice ? t`Sprachnachricht` : reply.has_files ? t`Datei` : '';

/** What stands below it */
export const amountOf = (file: { size: number } & Partial<Recording>) => (isRecording(file) ? `${lengthLabel(file.length_ms)} · ${sizeLabel(file.size)}` : sizeLabel(file.size));

/** What an app takes a voice message for that does not know them yet, and what it is called when somebody saves it. */
export function recordingName(type: string, now = new Date()): string {
	const two = (n: number) => String(n).padStart(2, '0');
	const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
	return `${t`Sprachnachricht`} ${day} ${two(now.getHours())}.${two(now.getMinutes())}.${type.includes('mp4') ? 'm4a' : 'webm'}`;
}
