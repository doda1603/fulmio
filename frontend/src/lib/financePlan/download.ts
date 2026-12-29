import { saveFile } from '../ui/saveFile';

/** Hands out a text as a file */
export function download(name: string, text: string, type = 'text/plain'): void {
	void saveFile(new Blob([text], { type: type + ';charset=utf-8' }), name);
}
