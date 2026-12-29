import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAll, upload } from './transfer';

class FakeRequest {
	static last: FakeRequest;
	upload: { onprogress?: (e: object) => void; onload?: () => void } = {};
	headers: Record<string, string> = {};
	status = 0;
	responseText = '';
	body?: FormData;
	aborted = false;
	onload?: () => void;
	onerror?: () => void;
	onabort?: () => void;
	onloadend?: () => void;
	constructor() {
		FakeRequest.last = this;
	}
	open() {}
	setRequestHeader(key: string, value: string) {
		this.headers[key] = value;
	}
	send(body: FormData) {
		this.body = body;
	}
	abort() {
		this.aborted = true;
		this.onabort?.();
		this.onloadend?.();
	}
	answer(status: number, text: string) {
		Object.assign(this, { status, responseText: text });
		this.onload?.();
		this.onloadend?.();
	}
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('Übertragung', () => {
	const begin = (signal?: AbortSignal) => {
		vi.stubGlobal('XMLHttpRequest', FakeRequest);
		const progress = vi.fn();
		return { progress, result: upload('/api', 'geheim', new Blob(['abc']), 'plan.pdf', progress, signal) };
	};

	it('schickt Name und Anmeldung mit und meldet den Fortschritt', async () => {
		const { progress, result } = begin();
		const request = FakeRequest.last;
		expect(request.headers.Authorization).toBe('Bearer geheim');
		expect((request.body!.get('file') as File).name).toBe('plan.pdf');
		request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
		request.upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 0 });
		expect(progress.mock.calls).toEqual([[0.25]]);
		request.answer(200, '{"id":"1"}');
		expect(await result).toEqual({ status: 200, data: { id: '1' } });
	});

	it('gibt auch eine unlesbare Ablehnung weiter und scheitert ohne Netz wie fetch', async () => {
		const first = begin();
		FakeRequest.last.answer(502, '<html>');
		expect(await first.result).toEqual({ status: 502, data: null });
		const second = begin();
		FakeRequest.last.onerror?.();
		await expect(second.result).rejects.toThrow(TypeError);
	});

	it('bricht ab, wenn es nicht mehr gebraucht wird', async () => {
		const stop = new AbortController();
		const { result } = begin(stop.signal);
		stop.abort();
		await expect(result).rejects.toMatchObject({ name: 'AbortError' });
		expect(FakeRequest.last.aborted).toBe(true);
	});

	it('wartet auf eine langsame Leitung, solange noch etwas vorangeht', async () => {
		vi.useFakeTimers();
		const { result } = begin();
		const request = FakeRequest.last;
		for (let loaded = 1; loaded <= 20; loaded++) {
			vi.advanceTimersByTime(100_000);
			request.upload.onprogress?.({ lengthComputable: true, loaded, total: 20 });
		}
		// All of it is up, now the server puts it away
		request.upload.onload?.();
		vi.advanceTimersByTime(5 * 60_000);
		expect(request.aborted).toBe(false);
		request.answer(200, '{"id":"1"}');
		expect(await result).toEqual({ status: 200, data: { id: '1' } });
		expect(vi.getTimerCount()).toBe(0);
	});

	it('gibt auf wie ohne Netz, wenn nichts mehr vorangeht', async () => {
		vi.useFakeTimers();
		const { result } = begin();
		const lost = expect(result).rejects.toThrow(TypeError);
		FakeRequest.last.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
		vi.advanceTimersByTime(2 * 60_000);
		await lost;
		expect(FakeRequest.last.aborted).toBe(true);
	});

	it('liest eine Antwort mit Fortschritt und gibt ihr den gewünschten Typ', async () => {
		const progress = vi.fn();
		const response = new Response('<script>', { headers: { 'Content-Type': 'text/html' } });
		const blob = await readAll(response, 8, 'application/octet-stream', progress);
		expect(blob.type).toBe('application/octet-stream');
		expect(blob.size).toBe(8);
		expect(progress).toHaveBeenLastCalledWith(1);
	});
});
