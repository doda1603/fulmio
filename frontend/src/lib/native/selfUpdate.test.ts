import { describe, expect, it, vi } from 'vitest';
import { get } from '../store';
import type { AppUpdate } from './appVersion';
import { createSelfUpdate } from './selfUpdate';

const NEW: AppUpdate = { must: false, installed: '10.53.0', newest: '10.54.0', platform: 'direct', store: null, file: { size: 5, sha256: 'ab' }, scanned: true };

function setup({ allowed = false, quiet = true } = {}) {
	const phone = { possible: true, allowed, quiet };
	const at = { busy: false, visible: true };
	const native = {
		updateState: vi.fn(async () => ({ ...phone })),
		allowUpdates: vi.fn(async () => ({ ...phone })),
		loadUpdate: vi.fn(async () => {}),
		installUpdate: vi.fn(async () => {}),
		putOffUpdate: vi.fn(async () => {})
	};
	const own = createSelfUpdate({ native, address: (version) => `https://x/${version}.apk`, busy: () => at.busy, visible: () => at.visible });
	const leave = async () => {
		at.visible = false;
		await own.left();
	};
	const back = async () => {
		at.visible = true;
		await own.returned();
	};
	return { own, native, phone, at, leave, back, view: () => get(own.view) };
}

describe('beim ersten Mal', () => {
	it('erklärt den einen Schalter, lädt danach von selbst weiter und installiert', async () => {
		const { own, native, phone, view } = setup();
		await own.offer(NEW);
		expect(view()).toMatchObject({ step: 'offer', open: false });
		expect(native.loadUpdate).not.toHaveBeenCalled();

		await own.start();
		expect(view()).toMatchObject({ step: 'permission', open: true });
		// Came back without switching it on
		await own.allow();
		expect(view()).toMatchObject({ step: 'permission' });

		phone.allowed = true;
		await own.allow();
		expect(native.loadUpdate).toHaveBeenCalledWith({ url: 'https://x/10.54.0.apk', size: 5, sha256: 'ab' });
		expect(native.installUpdate).toHaveBeenCalledWith({ later: false });
		expect(view()).toMatchObject({ step: 'installing' });
	});

	it('zeigt den Fortschritt, und nach einem Fehler geht es noch einmal', async () => {
		const { own, native, view } = setup({ allowed: true, quiet: false });
		native.loadUpdate.mockImplementationOnce(async () => {
			own.progress(40);
			expect(view()).toMatchObject({ step: 'loading', percent: 40 });
			throw new Error('HTTP 503');
		});
		await own.offer(NEW);
		await own.start();
		expect(view()).toMatchObject({ step: 'failed', open: true });
		own.progress(90);
		expect(view()!.step).toBe('failed');
		await own.start();
		expect(native.loadUpdate).toHaveBeenCalledTimes(2);
		expect(view()).toMatchObject({ step: 'installing' });
	});
});

describe('von selbst', () => {
	it('lädt im Hintergrund, zeigt nichts und wartet, bis niemand die App benutzt', async () => {
		const { own, native, leave, view } = setup({ allowed: true });
		await own.offer(NEW);
		expect(native.loadUpdate).toHaveBeenCalledTimes(1);
		expect(native.installUpdate).not.toHaveBeenCalled();
		expect(view()).toBeNull();
		await leave();
		expect(native.installUpdate).toHaveBeenCalledExactlyOnceWith({ later: true });
	});

	it('nimmt es zurück, wenn jemand wieder da ist, und versucht es beim nächsten Weglegen', async () => {
		const { own, native, leave, back } = setup({ allowed: true });
		await own.offer(NEW);
		await leave();
		await back();
		expect(native.putOffUpdate).toHaveBeenCalledTimes(1);
		await leave();
		expect(native.installUpdate).toHaveBeenCalledTimes(2);
	});

	it('beendet nie ein Gespräch und nichts Ungespeichertes', async () => {
		const { own, native, at, leave } = setup({ allowed: true });
		await own.offer(NEW);
		at.busy = true;
		await leave();
		expect(native.installUpdate).not.toHaveBeenCalled();
		at.busy = false;
		await leave();
		expect(native.installUpdate).toHaveBeenCalledTimes(1);
	});

	it('stellt vor Android 12 keine Frage aus dem Nichts', async () => {
		const { own, native, leave, view } = setup({ allowed: true, quiet: false });
		await own.offer(NEW);
		expect(view()).toMatchObject({ step: 'offer', open: false });
		await leave();
		expect(native.installUpdate).not.toHaveBeenCalled();
	});

	it('wartet auf jemanden, solange Google die Fassung nicht kennt, auch wenn sie schon geladen ist', async () => {
		const { own, native, leave, back, view } = setup({ allowed: true });
		const unknown = { ...NEW, scanned: false };
		await own.offer(unknown);
		expect(view()).toMatchObject({ step: 'offer', open: false });
		await own.start();
		// Google's window would cover everything that is said about it
		expect(view()).toMatchObject({ step: 'ready' });
		expect(native.installUpdate).not.toHaveBeenCalled();
		await own.install();
		own.failed({ cancelled: true, later: false });
		expect(native.installUpdate).toHaveBeenCalledTimes(1);
		await leave();
		expect(native.installUpdate).toHaveBeenCalledTimes(1);
		await back();
		await own.offer(NEW);
		await leave();
		expect(native.installUpdate).toHaveBeenLastCalledWith({ later: true });
	});

	it('merkt, wenn die Erlaubnis wieder weg ist', async () => {
		const { own, native, phone, leave, view } = setup({ allowed: true });
		await own.offer(NEW);
		phone.allowed = false;
		await leave();
		expect(native.installUpdate).not.toHaveBeenCalled();
		await own.offer(NEW);
		expect(view()).toMatchObject({ step: 'offer' });
	});

	it('fragt, sobald es von selbst nicht klappt', async () => {
		const { own, leave, view } = setup({ allowed: true });
		await own.offer(NEW);
		await leave();
		own.failed({ cancelled: false, later: true });
		expect(view()).toBeNull();
		await own.offer(NEW);
		expect(view()).toMatchObject({ step: 'offer', open: false });
	});

	it('holt es ohne Netz später nach und lädt nichts doppelt', async () => {
		const { own, native, leave } = setup({ allowed: true });
		native.loadUpdate.mockRejectedValueOnce(new Error('offline'));
		await own.offer(NEW);
		await leave();
		expect(native.installUpdate).not.toHaveBeenCalled();
		await own.offer(NEW);
		await own.offer(NEW);
		expect(native.loadUpdate).toHaveBeenCalledTimes(2);
		expect(native.installUpdate).toHaveBeenCalled();
	});
});

describe('wenn es sein muss', () => {
	const MUST = { ...NEW, must: true };

	it('öffnet sich von selbst und lässt sich nicht wegklicken, auch nicht nach einem Nein', async () => {
		const { own, view } = setup({ allowed: true });
		await own.offer(MUST);
		expect(view()).toMatchObject({ step: 'offer', open: true });
		own.close();
		expect(view()).toMatchObject({ open: true });
		await own.start();
		own.failed({ cancelled: true, later: false });
		expect(view()).toMatchObject({ step: 'offer', open: true });
	});

	it('geht weg, sobald der Server es nicht mehr verlangt', async () => {
		const { own, view } = setup();
		await own.offer(MUST);
		await own.offer(null);
		expect(view()).toBeNull();
	});
});

it('ein Nein zur Frage von Android schließt nur das Fenster', async () => {
	const { own, view } = setup({ allowed: true, quiet: false });
	await own.offer(NEW);
	await own.start();
	own.failed({ cancelled: true, later: false });
	expect(view()).toMatchObject({ step: 'offer', open: false });
	// A late answer after everything is over
	await own.offer(null);
	expect(() => own.failed({ cancelled: false, later: false })).not.toThrow();
});
