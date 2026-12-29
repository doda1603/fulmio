import { t } from '@lingui/core/macro';
import { inApp } from '../native/shell';

/** Long enough for the browser to begin with it */
const FORGET_MS = 1500;

/** Puts a file onto the device. The apps have no downloads, there the menu of the system offers where to put it. */
export async function saveFile(blob: Blob, name: string): Promise<void> {
	if (inApp) {
		await navigator.share({ files: [new File([blob], name, { type: blob.type })] }).catch((error: Error) => {
			// The message of the system is not a text for people
			if (error.name !== 'AbortError') throw new Error(t`Die Datei ließ sich nicht sichern`, { cause: error });
		});
		return;
	}
	const link = document.createElement('a');
	link.href = URL.createObjectURL(blob);
	link.download = name;
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(link.href), FORGET_MS);
}
