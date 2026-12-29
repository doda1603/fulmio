import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { eur, fmtInput, idxToYm, monthLong, parseNum, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import type { Etappe } from '$lib/financePlan/model';
import type { Sim } from '$lib/financePlan/simulate';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Haken, Panel } from '../Panel';
import { useUi } from '../ui';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { mitZielen } from './meldung';

interface Eingabe {
	name: string;
	betrag: string;
	monat: string;
	entnahme: boolean;
	notiz: string;
}

function lesen(e: Eingabe, id: string): { fehler: { feld: 'name' | 'betrag'; text: string } | null; item: Etappe } {
	const betrag = parseNum(e.betrag), name = e.name.trim();
	const fehler = !name
		? { feld: 'name' as const, text: t`Bitte gib einen Namen ein.` }
		: betrag === null || betrag <= 0
			? { feld: 'betrag' as const, text: t`Bitte gib einen Zielbetrag ein, zum Beispiel 15.000.` }
			: null;
	return { fehler, item: { id, name, betrag: betrag ?? 0, monat: e.monat, entnahme: e.entnahme, notiz: e.notiz.trim() } };
}
const speichern =
	(item: Etappe, szId: string): Aenderung =>
	(d) => {
		const s = d.szenarien.find((x) => x.id === szId)!, i = s.etappen.findIndex((x) => x.id === item.id);
		if (i >= 0) s.etappen[i] = { ...item };
		else s.etappen.push({ ...item });
	};

/** What the plan expects by then */
function prognose(sim: Sim, monat: string): string {
	const mi = ymToIdx(monat), k = mi - sim.start;
	if (k < 0) return t`Der Monat liegt vor dem Planbeginn.`;
	if (k < sim.rows.length) return t`Aktuelle Prognose für Ende ${monthLong(mi)}: ${eur(sim.rows[k].saldo)}.`;
	return t`Der Monat liegt nach dem Planungszeitraum. Die App rechnet für die Auswertung bis dorthin weiter.`;
}

export function EtappePanel({ e: alt }: { e: Etappe | null }) {
	const ui = useUi(), { App, tun } = ui;
	const sz = ui.S(), sim = App.sim!;
	const [id] = useState(() => alt?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular<Eingabe>(() => ({
		name: alt?.name ?? '',
		betrag: fmtInput(alt?.betrag),
		monat: alt?.monat ?? idxToYm(sim.start + Math.min(12, sim.n - 1)), // in one year
		entnahme: alt?.entnahme ?? false,
		notiz: alt?.notiz ?? '',
	}));
	const name = useRef<HTMLInputElement>(null), betrag = useRef<HTMLInputElement>(null);
	useAnfangsfokus(alt ? betrag : name);

	const { fehler: falsch, item } = lesen(e, id), aendern = falsch ? null : speichern(item, sz.id);
	const gilt = useGiltAuchFuer(
		aendern,
		alt &&
			((s) => {
				s.etappen = s.etappen.filter((x) => x.id !== id);
			})
	);

	function absenden() {
		if (falsch || !aendern) {
			setFehler(falsch?.text ?? '');
			insFeld(falsch && { name, betrag }[falsch.feld].current);
			return;
		}
		const { ziele } = gilt;
		tun.panelZu();
		tun.commit(aendern, { ziele, toast: mitZielen(alt ? t`Zieletappe „${item.name}“ gespeichert` : t`Zieletappe „${item.name}“ angelegt`, ziele, ui.szName), undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.loeschen('etappe', id);
	}
	return (
		<Panel titel={alt ? t`Zieletappe bearbeiten` : t`Neue Zieletappe`} ok={alt ? t`Speichern` : t`Hinzufügen`} onAbsenden={absenden} onLoeschen={alt ? loeschen : undefined}>
			<Feld label={t`Name`}>
				<input className="input" name="name" ref={name} value={e.name} placeholder={t`z. B. Notgroschen`} autoComplete="off" onChange={(ev) => setze({ name: ev.target.value })} />
			</Feld>
			<div className="pair">
				<Feld label={t`Zielbetrag`}>
					<ZahlFeld einheit="€" name="betrag" ref={betrag} value={e.betrag} placeholder="0" onWert={(text) => setze({ betrag: text })} />
				</Feld>
				<MonatFeld label={t`Erreicht bis Ende`} wert={e.monat} onWahl={(ym) => ym && setze({ monat: ym })} />
			</div>
			<Haken
				an={e.entnahme}
				onAn={(entnahme) => setze({ entnahme })}
				hinweis={t`Zum Beispiel eine Anzahlung: Der Betrag wird im Zielmonat vom Kapital abgezogen und die Prognose rechnet danach mit dem Rest weiter.`}
			>
				{t`Betrag im Zielmonat ausgeben`}
			</Haken>
			<Feld label={t`Notiz`}>
				<textarea className="input" name="notiz" rows={3} value={e.notiz} onChange={(ev) => setze({ notiz: ev.target.value })} />
			</Feld>
			<Vorschau fehler={fehler}>{prognose(sim, e.monat)}</Vorschau>
			{gilt.feld}
		</Panel>
	);
}
