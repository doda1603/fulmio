import { useEffect, useRef, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { flushSync } from 'react-dom';
import { sucheAlles, TREFFER_ART, type Treffer } from '$lib/financePlan/suche';
import { useUi } from '../ui';
import { Zeichen } from '../Zeichen';

function useTreffer(q: string): Treffer[] {
	const ui = useUi();
	return sucheAlles(ui.App.data!, ui.S(), q, ui.personName, ui.topfName);
}

/**
 * Search across everything: items, loans, assets, goals and notes of the shown scenario and all
 * bookings. The focus stays in the field, arrow keys select, Enter opens the result.
 */
export function Suche() {
	const ui = useUi(), { tun } = ui;
	const [q, setQ] = useState('');
	const [gewaehlt, setGewaehlt] = useState(0);
	const feld = useRef<HTMLInputElement>(null), liste = useRef<HTMLUListElement>(null);
	const treffer = useTreffer(q), wahl = Math.min(gewaehlt, treffer.length - 1);

	useEffect(() => feld.current!.focus(), []);

	function oeffnen(t: Treffer | undefined) {
		if (!t) return;
		// Close first, then open: otherwise the browser returns the focus to the search field after the panel
		flushSync(tun.dialogZu);
		tun.trefferOeffnen(t);
	}
	function tasten(ev: KeyboardEvent) {
		if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
		ev.preventDefault();
		if (!treffer.length) return;
		const neu = (wahl + (ev.key === 'ArrowDown' ? 1 : -1) + treffer.length) % treffer.length;
		setGewaehlt(neu);
		liste.current!.children[neu].scrollIntoView({ block: 'nearest' });
	}
	function absenden(ev: SubmitEvent) {
		ev.preventDefault();
		oeffnen(treffer[wahl]);
	}
	return (
		<form className="sa-suche" onSubmit={absenden}>
			<div className="m-body">
				<h2 className="sr-only">Im Plan suchen</h2>
				<label className="sa-suche-feld">
					<span aria-hidden="true">
						<Zeichen name="search" />
					</span>
					<input
						className="input"
						type="search"
						name="q"
						ref={feld}
						value={q}
						placeholder="Posten, Kredit, Ziel, Buchung, Notiz …"
						aria-label="Im Plan suchen"
						autoComplete="off"
						enterKeyHint="go"
						role="combobox"
						aria-expanded="true"
						aria-controls="sucheListe"
						aria-autocomplete="list"
						aria-activedescendant={treffer.length ? `st${wahl}` : undefined}
						onChange={(ev) => {
							setQ(ev.target.value);
							setGewaehlt(0);
						}}
						onKeyDown={tasten}
					/>
				</label>
				<ul className="sa-suche-liste" id="sucheListe" role="listbox" aria-label="Treffer" ref={liste}>
					{treffer.map((t, i) => (
						// The keys are handled by the search field (aria-activedescendant)
						// eslint-disable-next-line jsx-a11y/click-events-have-key-events
						<li key={`${t.art} ${t.id}`} role="option" id={`st${i}`} data-i={i} aria-selected={i === wahl} onClick={() => oeffnen(t)}>
							<span className="sa-suche-art">{TREFFER_ART[t.art]}</span>
							<b>{t.titel}</b>
							<small>{t.unter}</small>
						</li>
					))}
					{!treffer.length && q.trim() && <li className="sa-suche-leer">Nichts gefunden.</li>}
				</ul>
				<p className="hint sa-suche-hinweis">
					{ui.App.data!.szenarien.length > 1 && `Sucht im Szenario „${ui.S().name}“ und in den Buchungen. `}Pfeiltasten wählen, Enter öffnet.
				</p>
			</div>
			<div className="m-foot">
				<button type="button" className="btn quiet" onClick={tun.dialogZu}>
					Schließen
				</button>
			</div>
		</form>
	);
}
