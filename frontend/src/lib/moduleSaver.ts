import { t } from '@lingui/core/macro';
import type { ModulePermissions } from './authService';
import { changedKeys, selectionFrom, withAll, type ModuleKey } from './moduleSelection';

/**
 * Saves the module selection by itself: after a short pause, one transfer after
 * the other. No interface, the page only subscribes to the state.
 */

export const SAVE_DELAY_MS = 600;
export const UNDO_MS = 8000;
export const SAVED_NOTE_MS = 1800;

type Permissions = ModulePermissions | undefined;

export interface SelectionState {
	/** Last confirmed by the server */
	saved: ModulePermissions;
	/** What is shown */
	draft: ModulePermissions;
	/** Enabled by the admin */
	permissions: Permissions;
	sync: 'idle' | 'pending' | 'saving' | 'error';
	error: string | null;
	justSaved: boolean;
	/** State before "Alle an/aus", as long as it can be restored */
	undo: { label: string; selection: ModulePermissions } | null;
}

export interface ModuleSaver {
	getState: () => SelectionState;
	subscribe: (listener: () => void) => () => void;
	toggle: (key: ModuleKey) => void;
	setAll: (on: boolean) => void;
	restore: () => void;
	/** Send immediately, for example after an error */
	flush: () => void;
	/** State from the server, from a background fetch or from another device */
	receive: (enabled: Permissions, permissions: Permissions) => void;
	/** Whoever leaves the page during the pause loses nothing */
	leave: () => void;
}

/** `send` transfers the selection and returns what the server made of it. */
export function createModuleSaver(enabled: Permissions, permissions: Permissions, send: (selection: ModulePermissions) => Promise<Permissions>): ModuleSaver {
	const start = selectionFrom(enabled);
	let state: SelectionState = { saved: start, draft: start, permissions, sync: 'idle', error: null, justSaved: false, undo: null };
	const listeners = new Set<() => void>();
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let undoTimer: ReturnType<typeof setTimeout> | undefined;
	let noteTimer: ReturnType<typeof setTimeout> | undefined;
	let sending = false;
	let again = false;

	function set(change: Partial<SelectionState>): void {
		state = { ...state, ...change };
		for (const listener of listeners) listener();
	}

	const hasChanges = () => changedKeys(state.saved, state.draft, state.permissions).length > 0;

	function change(draft: ModulePermissions, undo = state.undo): void {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(flush, SAVE_DELAY_MS);
		set({ draft, undo, sync: 'pending', error: null, justSaved: false });
	}

	async function flush(): Promise<void> {
		clearTimeout(saveTimer);
		saveTimer = undefined;
		if (sending) {
			again = true;
			return;
		}
		if (!hasChanges()) {
			set({ sync: 'idle' });
			return;
		}
		sending = true;
		set({ sync: 'saving' });
		try {
			const confirmed = await send(state.draft);
			set({ saved: selectionFrom(confirmed), sync: 'idle', justSaved: true });
			clearTimeout(noteTimer);
			noteTimer = setTimeout(() => set({ justSaved: false }), SAVED_NOTE_MS);
		} catch (e) {
			set({ sync: 'error', error: e instanceof Error ? e.message : t`Speichern fehlgeschlagen` });
		} finally {
			sending = false;
		}
		// Toggled further during the transfer: send right after
		if (again || (state.sync === 'idle' && hasChanges())) {
			again = false;
			flush();
		}
	}

	return {
		getState: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		toggle(key) {
			change({ ...state.draft, [key]: !state.draft[key] });
		},
		setAll(on) {
			const before = state.draft;
			const next = withAll(before, state.permissions, on);
			if (!changedKeys(before, next, state.permissions).length) return;
			clearTimeout(undoTimer);
			undoTimer = setTimeout(() => set({ undo: null }), UNDO_MS);
			change(next, { label: on ? t`Alle an` : t`Alle aus`, selection: before });
		},
		restore() {
			if (!state.undo) return;
			clearTimeout(undoTimer);
			change(state.undo.selection, null);
		},
		flush,
		receive(enabled, permissions) {
			set({ permissions });
			// It only applies while nothing is pending here
			if (state.sync !== 'idle' || hasChanges()) return;
			const fromServer = selectionFrom(enabled);
			set({ saved: fromServer, draft: fromServer });
		},
		leave() {
			clearTimeout(undoTimer);
			clearTimeout(noteTimer);
			if (saveTimer) flush();
		}
	};
}
