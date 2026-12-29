import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModulePermissions } from './authService';
import { createModuleSaver, SAVE_DELAY_MS, SAVED_NOTE_MS, UNDO_MS } from './moduleSaver';
import { selectionFrom } from './moduleSelection';

const all = selectionFrom(undefined);

/** Server that gives each response only on demand. */
function setup(permissions?: ModulePermissions) {
	const calls: { selection: ModulePermissions; accept: () => void; refuse: (text: string) => void }[] = [];
	const saver = createModuleSaver(all, permissions, (selection) => new Promise((resolve, reject) => calls.push({ selection, accept: () => resolve(selection), refuse: (text) => reject(new Error(text)) })));
	return { saver, calls };
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('createModuleSaver', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('zeigt eine Änderung sofort und sendet erst nach der Pause, mehrere zusammen', async () => {
		const { saver, calls } = setup();
		saver.toggle('weather');
		await tick(SAVE_DELAY_MS - 1);
		saver.toggle('crew');
		expect(saver.getState()).toMatchObject({ sync: 'pending', draft: { weather: false, crew: false } });
		await tick(SAVE_DELAY_MS - 1);
		expect(calls).toHaveLength(0);
		await tick(1);
		expect(calls).toHaveLength(1);
		expect(calls[0].selection).toEqual({ ...all, weather: false, crew: false });

		calls[0].accept();
		await tick();
		expect(saver.getState()).toMatchObject({ sync: 'idle', justSaved: true, saved: { weather: false, crew: false } });
		await tick(SAVED_NOTE_MS);
		expect(saver.getState().justSaved).toBe(false);
	});

	it('sendet nichts, wenn hin und zurück geschaltet wurde', async () => {
		const { saver, calls } = setup();
		saver.toggle('weather');
		saver.toggle('weather');
		await tick(SAVE_DELAY_MS);
		expect(calls).toHaveLength(0);
		expect(saver.getState().sync).toBe('idle');
	});

	it('schickt gleich hinterher, was sich während der Übertragung ändert', async () => {
		const { saver, calls } = setup();
		saver.toggle('weather');
		await tick(SAVE_DELAY_MS);
		saver.toggle('forex');
		calls[0].accept();
		await tick();
		expect(calls).toHaveLength(2);
		expect(calls[1].selection).toMatchObject({ weather: false, forex: false });
		// Never two at once, even if the pause expires during the transfer
		saver.toggle('crew');
		await tick(SAVE_DELAY_MS);
		expect(calls).toHaveLength(2);
		calls[1].accept();
		await tick();
		expect(calls[2].selection).toMatchObject({ weather: false, forex: false, crew: false });
	});

	it('behält die Auswahl, wenn der Server ablehnt, und sendet sie auf Wunsch noch einmal', async () => {
		const { saver, calls } = setup();
		saver.toggle('weather');
		await tick(SAVE_DELAY_MS);
		calls[0].refuse('Datenbank nicht erreichbar');
		await tick();
		expect(saver.getState()).toMatchObject({ sync: 'error', error: 'Datenbank nicht erreichbar', draft: { weather: false }, saved: { weather: true } });
		saver.flush();
		expect(calls).toHaveLength(2);
		calls[1].accept();
		await tick();
		expect(saver.getState()).toMatchObject({ sync: 'idle', saved: { weather: false } });
	});

	it('schaltet nur Freigegebenes und holt den Stand davor zurück', async () => {
		const { saver, calls } = setup({ ...all, crew: false });
		saver.toggle('weather');
		saver.setAll(false);
		expect(saver.getState().draft).toEqual({ ...Object.fromEntries(Object.keys(all).map((key) => [key, false])), crew: true });
		expect(saver.getState().undo?.label).toBe('Alle aus');
		saver.restore();
		expect(saver.getState()).toMatchObject({ undo: null, draft: { ...all, weather: false } });
		await tick(SAVE_DELAY_MS);
		expect(calls[0].selection).toEqual({ ...all, weather: false });
	});

	it('vergisst den alten Stand nach einer Weile', async () => {
		const { saver } = setup();
		saver.setAll(false);
		await tick(UNDO_MS);
		expect(saver.getState().undo).toBeNull();
	});

	it('übernimmt den Stand vom Server nur, solange nichts offen ist', async () => {
		const { saver } = setup();
		saver.receive({ ...all, forex: false }, undefined);
		expect(saver.getState()).toMatchObject({ draft: { forex: false }, saved: { forex: false } });
		saver.toggle('weather');
		saver.receive(all, { ...all, courses: false });
		expect(saver.getState()).toMatchObject({ draft: { forex: false, weather: false }, permissions: { courses: false } });
	});

	it('sendet beim Verlassen sofort, was noch in der Pause steckt', async () => {
		const { saver, calls } = setup();
		saver.leave();
		expect(calls).toHaveLength(0);
		saver.toggle('weather');
		saver.leave();
		expect(calls).toHaveLength(1);
	});
});
