import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { eur, fmtSatz, monthLong, monthShort, parseNum, uid, ymToIdx } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import type { DepotPlan } from '$lib/financePlan/model';
import type { Sim } from '$lib/financePlan/simulate';
import { useGiltAuchFuer } from '../GiltAuchFuer';
import { Feld, Panel } from '../Panel';
import { useUi } from '../ui';
import { naechsterMonat } from './Depot';
import { insFeld, MonatFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';
import { mitZielen } from './meldung';

interface Eingabe {
	anteil: string;
	von: string;
	bis: string | null;
}

function lesen(e: Eingabe, id: string): { fehler: { feld: 'anteil' | 'bis'; text: string } | null; item: DepotPlan } {
	const anteil = parseNum(e.anteil);
	const fehler =
		anteil === null || anteil < 0 || anteil > 100
			? { feld: 'anteil' as const, text: t`Bitte einen Anteil zwischen 0 und 100 % eintragen.` }
			: e.bis && ymToIdx(e.bis) < ymToIdx(e.von)
				? { feld: 'bis' as const, text: t`Das Ende liegt vor dem Anfang.` }
				: null;
	return { fehler, item: { id, von: e.von, bis: e.bis, anteil: anteil ?? 0 } };
}
const speichern =
	(item: DepotPlan, szId: string): Aenderung =>
	(d) => {
		const plaene = d.szenarien.find((s) => s.id === szId)?.depot?.plaene;
		if (!plaene) return;
		const i = plaene.findIndex((q) => q.id === item.id);
		if (i >= 0) plaene[i] = { ...item };
		else plaene.push({ ...item });
	};

const spanne = (p: DepotPlan): string => {
	const von = monthShort(ymToIdx(p.von));
	return p.bis ? t`„${von} bis ${monthShort(ymToIdx(p.bis))}“` : t`„ab ${von}“`;
};
const letzter = (p: DepotPlan): number => (p.bis ? ymToIdx(p.bis) : Infinity);

/** How much that is in the first month and whether two periods overlap */
function vorschau(x: DepotPlan, sim: Sim, plaene: DepotPlan[]): string {
	const von = ymToIdx(x.von), mi = Math.max(von, sim.start), r = sim.rows.find((y) => y.mi === mi);
	const teile: string[] = [];
	if (r)
		teile.push(
			r.sparrate > 0
				? t`Im ${monthLong(mi)} sind das ${eur((r.sparrate * x.anteil) / 100)} von ${eur(r.sparrate)} Sparrate.`
				: t`Im ${monthLong(mi)} geht nichts aufs Sparkonto, also auch nichts ins Depot.`
		);
	const andere = plaene.filter((q) => q.id !== x.id && ymToIdx(q.von) <= letzter(x) && letzter(q) >= von);
	if (andere.length) {
		const spannen = andere.map(spanne).reduce((a, b) => t`${a} und ${b}`);
		teile.push(
			andere.length === 1
				? t`Überschneidet sich mit dem Zeitraum ${spannen}. In der gemeinsamen Zeit gilt der später beginnende.`
				: t`Überschneidet sich mit den Zeiträumen ${spannen}. In der gemeinsamen Zeit gilt der später beginnende.`
		);
	}
	return teile.join(' ');
}

/** From when to when and what percentage of the savings rate goes into the investment account */
export function DepotPlanPanel({ p }: { p: DepotPlan | null }) {
	const ui = useUi(), { App, tun } = ui, sz = ui.S();
	const [id] = useState(() => p?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular<Eingabe>(() => ({ anteil: fmtSatz(p?.anteil), von: p?.von ?? naechsterMonat(sz), bis: p?.bis ?? null }));
	const anteil = useRef<HTMLInputElement>(null), bis = useRef<HTMLDivElement>(null);
	useAnfangsfokus(anteil);

	const { fehler: falsch, item } = lesen(e, id), aendern = falsch ? null : speichern(item, sz.id);
	const gilt = useGiltAuchFuer(
		aendern,
		p &&
			((s) => {
				if (s.depot) s.depot.plaene = s.depot.plaene.filter((q) => q.id !== id);
			})
	);

	function absenden() {
		if (falsch || !aendern) {
			setFehler(falsch?.text ?? '');
			insFeld(falsch && { anteil, bis }[falsch.feld].current);
			return;
		}
		const { ziele } = gilt;
		tun.panelZu();
		tun.commit(aendern, { ziele, toast: mitZielen(p ? t`Zeitraum gespeichert` : t`Zeitraum angelegt`, ziele, ui.szName), undoable: true });
	}
	return (
		<Panel titel={p ? t`Zeitraum bearbeiten` : t`Neuer Zeitraum`} ok={p ? t`Speichern` : t`Hinzufügen`} onAbsenden={absenden}>
			<Feld label={t`Anteil der Sparrate`} hinweis={t`0 % heißt: In dieser Zeit geht nichts ins Depot.`}>
				<ZahlFeld einheit="%" name="anteil" ref={anteil} value={e.anteil} placeholder={t`z. B. 25`} onWert={(text) => setze({ anteil: text })} />
			</Feld>
			<div className="pair">
				<MonatFeld label={t`von`} wert={e.von} onWahl={(ym) => ym && setze({ von: ym })} />
				<MonatFeld label={t`bis`} ref={bis} wert={e.bis} onWahl={(ym) => setze({ bis: ym })} optional />
			</div>
			<span className="hint" style={{ marginTop: -8 }}>
				{t`Ohne Ende läuft er bis zum Planende. Überschneiden sich zwei Zeiträume, gilt der später beginnende. Einzelne Monate änderst du unter „Monat für Monat“.`}
			</span>
			<Vorschau fehler={fehler}>{falsch ? '' : vorschau(item, App.sim!, sz.depot?.plaene ?? [])}</Vorschau>
			{gilt.feld}
		</Panel>
	);
}
