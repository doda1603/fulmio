/** Large files both ways, with progress. Uploads need XMLHttpRequest: fetch says nothing until it is over. */

/**
 * How long an upload may stand still. How long it takes altogether does not matter: 4 MB with one bar
 * of reception need minutes. A little more than on the server (slow_upload.go), so that its answer still arrives.
 */
const STALL_MS = 2 * 60_000;
/** Everything is on its way: the last part has to get through, and the server puts the file away. */
const STORE_MS = 6 * 60_000;

export interface Answer {
	status: number;
	/** null if it is not readable */
	data: unknown;
}

export function upload(url: string, token: string, file: Blob, name: string, onProgress: (part: number) => void, signal?: AbortSignal, fields: Record<string, string> = {}): Promise<Answer> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
		const form = new FormData();
		for (const [field, value] of Object.entries(fields)) form.append(field, value);
		form.append('file', file, name);
		const request = new XMLHttpRequest();
		request.open('POST', url);
		request.setRequestHeader('Authorization', `Bearer ${token}`);
		const lost = () => reject(new TypeError('Failed to fetch'));
		let patience: ReturnType<typeof setTimeout>;
		const wait = (ms: number) => {
			clearTimeout(patience);
			patience = setTimeout(() => {
				lost();
				request.abort();
			}, ms);
		};
		request.upload.onprogress = (event) => {
			wait(STALL_MS);
			if (event.lengthComputable) onProgress(event.loaded / event.total);
		};
		request.upload.onload = () => wait(STORE_MS);
		request.onloadend = () => clearTimeout(patience);
		request.onerror = lost;
		request.onabort = () => reject(new DOMException('aborted', 'AbortError'));
		request.onload = () => {
			let data: unknown = null;
			try {
				data = JSON.parse(request.responseText);
			} catch {}
			resolve({ status: request.status, data });
		};
		signal?.addEventListener('abort', () => request.abort(), { once: true });
		wait(STALL_MS);
		request.send(form);
	});
}

/** Reads an answer to the end. `size` comes with the message, not every connection passes the length on. */
export async function readAll(response: Response, size: number, type: string, onProgress: (part: number) => void): Promise<Blob> {
	if (!response.body) return new Blob([await response.blob()], { type });
	const reader = response.body.getReader();
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let read = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		parts.push(value as Uint8Array<ArrayBuffer>);
		read += value.length;
		onProgress(Math.min(1, read / Math.max(1, size)));
	}
	return new Blob(parts, { type });
}
