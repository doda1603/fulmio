import { useEffect, useState, type ComponentProps, type ReactNode, type Ref, type RefObject } from 'react';
import { Affix, MonatWahl } from '../felder';
import { useUi } from '../ui';
import { mitFinger } from '../zeiger';

/* What the forms in the panels have in common */

/** A panel's inputs as typed. An error from submitting stays until someone changes something */
export function useFormular<T extends object>(anfang: () => T) {
	const [werte, setWerte] = useState(anfang);
	const [fehler, setFehler] = useState('');
	function setze(change: Partial<T>): void {
		setWerte((alt) => ({ ...alt, ...change }));
		setFehler('');
	}
	return { werte, setze, fehler, setFehler };
}

/** The cursor is in this field on opening. Not with a finger, or the keyboard would pop up right away */
export function useAnfangsfokus(feld: RefObject<HTMLElement | null>): void {
	useEffect(() => {
		if (!mitFinger()) feld.current?.focus();
	}, [feld]);
}
/** Focuses a field; for month and year, the month */
export function insFeld(el: HTMLElement | null): void {
	(el?.querySelector('select') ?? el)?.focus();
}

/** Number with a unit after it. It is only read when calculating (`parseNum`); the field keeps what was typed */
export function ZahlFeld({ einheit, breite, onWert, ...rest }: { einheit: string; breite?: number; onWert: (text: string) => void } & Omit<ComponentProps<'input'>, 'onChange'>) {
	return (
		<Affix einheit={einheit} breite={breite}>
			<input className="input" inputMode="decimal" onChange={(e) => onWert(e.target.value)} {...rest} />
		</Affix>
	);
}

/** Month and year with a label */
export function MonatFeld({ label, ref, ...wahl }: { label: string; ref?: Ref<HTMLDivElement> } & Omit<ComponentProps<typeof MonatWahl>, 'sim'>) {
	const { App } = useUi();
	return (
		<div className="field" ref={ref}>
			<span className="field-label">{label}</span>
			<MonatWahl sim={App.sim} {...wahl} />
		</div>
	);
}

/** Line below the fields: what the input does or, after submitting, what is still missing */
export function Vorschau({ fehler, children }: { fehler: string; children?: ReactNode }) {
	return (
		<p className="hint" aria-live="polite">
			{fehler ? <span className="status-gap">{fehler}</span> : children}
		</p>
	);
}
