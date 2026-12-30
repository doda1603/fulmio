import { crewApi } from './api';
import { typed, unlockFile } from './enclosures';
import { shownAs } from './files';
import type { CrewFile } from './types';

/** Loads an attachment, and opens it if it was encrypted between two people. `reported`: for the superadmin, who sees it because of a report. */
export async function loadAttachment(file: Pick<CrewFile, 'id' | 'name' | 'mime' | 'size' | 'length_ms' | 'key'>, reported = false, onProgress: (part: number) => void = () => {}, signal = new AbortController().signal): Promise<Blob> {
	const blob = await crewApi.file(file, reported, onProgress, signal);
	if (!file.key) return blob;
	return typed(await unlockFile(blob, file.key), file, shownAs({ name: file.name, mime: '' }).type);
}
