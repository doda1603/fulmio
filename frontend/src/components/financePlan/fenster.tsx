import { Fragment, useLayoutEffect, useRef, type FocusEvent, type ReactNode, type SyntheticEvent } from 'react';
import { Stand } from '$lib/financePlan/stand';
import { inApp } from '$lib/native/shell';
import { useBackClose } from '$lib/react/useBackClose';
import { useStand } from './useStand';
import { imFokus, inhaltMarkieren } from './zeiger';

interface Inhalt {
	/** counts up with every new content: a form inside then starts with its initial values */
	nr: number;
	inhalt: ReactNode;
	klasse: string;
	/** cannot be dismissed (without a password there is nothing to show) */
	fest: boolean;
}
const leer = (): Inhalt => ({ nr: 0, inhalt: null, klasse: '', fest: false });

export type Fenster = ReturnType<typeof createFenster>;

/** The panel on the right edge and the dialog in the middle. There is one of each, new content replaces the old */
export function createFenster() {
	const panel = new Stand(leer), dialog = new Stand(leer);
	/** tells whoever asked when the dialog closes without an answer */
	let ohneAntwort: (() => void) | null = null;
	const setze = (stand: Stand<Inhalt>, inhalt: ReactNode, klasse = '', fest = false) => stand.update({ nr: stand.state.nr + 1, inhalt, klasse, fest });

	function dialogZu(): void {
		const bescheid = ohneAntwort;
		ohneAntwort = null;
		if (dialog.state.inhalt !== null) setze(dialog, null);
		bescheid?.();
	}
	return {
		panel,
		dialog,
		offen: (): boolean => panel.state.inhalt !== null || dialog.state.inhalt !== null,
		oeffnePanel: (inhalt: ReactNode, klasse?: string): void => setze(panel, inhalt, klasse),
		panelZu(): void {
			if (panel.state.inhalt !== null) setze(panel, null);
		},
		/** Shows a dialog that nobody is waiting for */
		zeigeDialog(inhalt: ReactNode, fest = false): void {
			dialogZu();
			setze(dialog, inhalt, '', fest);
		},
		dialogZu,
		/** Asks something: `bauen` receives the function that answers and closes. null means canceled */
		frage<T>(bauen: (antworte: (wert: T | null) => void) => ReactNode, fest = false): Promise<T | null> {
			dialogZu();
			return new Promise((resolve) => {
				ohneAntwort = () => resolve(null);
				const antworte = (wert: T | null) => {
					resolve(wert);
					dialogZu();
				};
				setze(dialog, bauen(antworte), '', fest);
			});
		},
	};
}

/** `<dialog>` at the end of the page. The browser opens and closes it, so that focus and Escape work correctly */
export function FensterHost({ stand, id, klasse, zu }: { stand: Stand<Inhalt>; id: string; klasse: string; zu: () => void }) {
	const ref = useRef<HTMLDialogElement>(null);
	const { nr, inhalt, klasse: mehr, fest } = useStand(stand);
	const offen = inhalt !== null;

	useLayoutEffect(() => {
		const d = ref.current!;
		if (offen && !d.open) d.showModal();
		else if (!offen && d.open) d.close();
		// New content in an open window: whatever had the focus disappeared with the old content
		else if (offen && !d.contains(imFokus(d))) d.querySelector<HTMLElement>('button, input, select, textarea, a[href]')?.focus();
	}, [offen, nr]);

	// In the browser the back button closes a <dialog> by itself, in the app it does not
	useBackClose(inApp && offen && !fest, zu);

	function abbrechen(ev: SyntheticEvent) {
		if (ev.target === ref.current && fest) ev.preventDefault();
	}
	function geschlossen(ev: SyntheticEvent) {
		if (ev.target !== ref.current || stand.state.inhalt === null) return;
		// Pressing Escape twice gets past the blocked cancel in Chrome
		if (fest) ref.current.showModal();
		else zu();
	}
	/** Number fields select their content, text fields (names, notes) do not */
	function fokus(ev: FocusEvent) {
		if (ev.target instanceof HTMLInputElement && ev.target.inputMode === 'decimal') inhaltMarkieren(ev.target);
	}

	return (
		<dialog ref={ref} id={id} className={mehr ? `${klasse} ${mehr}` : klasse} onCancel={abbrechen} onClose={geschlossen} onFocus={fokus}>
			<Fragment key={nr}>{inhalt}</Fragment>
		</dialog>
	);
}
