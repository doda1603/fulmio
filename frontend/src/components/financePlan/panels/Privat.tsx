import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { eurC, fmtInput, monthLong, parseNum, uid } from '$lib/financePlan/format';
import type { Aenderung } from '$lib/financePlan/gilt';
import { kontoPosten, personenVerteilung, privatGeld } from '$lib/financePlan/konten';
import { PRIVAT_RHYTHMEN, RHYTHMEN, type PrivatAusgabe } from '$lib/financePlan/model';
import { Feld, Panel } from '../Panel';
import { useUi } from '../ui';
import { insFeld, useAnfangsfokus, useFormular, Vorschau, ZahlFeld } from './formular';

type PersonW = PrivatAusgabe['person'];
interface Eingabe {
	name: string;
	betrag: string;
	rhythmus: number;
	person: PersonW;
}

function lesen(e: Eingabe, id: string): { fehler: { feld: 'name' | 'betrag'; text: string } | null; item: PrivatAusgabe } {
	const betrag = parseNum(e.betrag), name = e.name.trim();
	const fehler = !name
		? { feld: 'name' as const, text: t`Bitte gib eine Bezeichnung ein.` }
		: betrag === null || betrag < 0
			? { feld: 'betrag' as const, text: t`Bitte gib einen Betrag ein, zum Beispiel 25.` }
			: null;
	return { fehler, item: { id, person: e.person, name, betrag: betrag ?? 0, rhythmus: e.rhythmus } };
}

const speichern =
	(item: PrivatAusgabe): Aenderung =>
	(d) => {
		const liste = (d.privat ??= []), i = liste.findIndex((q) => q.id === item.id);
		if (i >= 0) liste[i] = item;
		else liste.push(item);
	};

/** What the person has left free in the month shown, with this expense instead of the old one */
function useVorschau(x: PrivatAusgabe | null): string {
	const ui = useUi(), { App } = ui;
	if (!x) return '';
	const mi = ui.kontoMonat(), w = x.person === '2' ? 2 : 1, wer = ui.personName(w), monat = monthLong(mi);
	const eigen = personenVerteilung(App.sim!, kontoPosten(ui.S()), mi)?.P[w].eigenSum ?? 0;
	const g = privatGeld([...(App.data!.privat ?? []).filter((q) => q.id !== x.id), x], w, eigen);
	const anteilig = x.rhythmus === 1 ? '' : t`Im Monat sind das ${eurC(x.betrag / x.rhythmus)}, so viel legt ${wer} dafür jeden Monat zur Seite.`;
	const frei =
		g.frei >= -0.005
			? t`Damit bleiben ${wer} im ${monat} ${eurC(g.frei)} von ${eurC(g.geld)} frei zum Ausgeben.`
			: t`Damit fehlen ${wer} im ${monat} ${eurC(-g.frei)}: Das persönliche Geld (${eurC(g.geld)}) reicht nicht.`;
	return anteilig ? `${anteilig} ${frei}` : frei;
}

/**
 * A person pays it from their personal money (transfers tab). Applies to all scenarios (`data.privat`)
 * and does not count in the plan, hence no "Gilt auch für".
 */
export function PrivatPanel({ p, who }: { p: PrivatAusgabe | null; who: '1' | '2' }) {
	const ui = useUi(), { tun } = ui;
	const [id] = useState(() => p?.id ?? uid());
	const { werte: e, setze, fehler, setFehler } = useFormular<Eingabe>(() => ({ name: p?.name ?? '', betrag: fmtInput(p?.betrag), rhythmus: p?.rhythmus ?? 1, person: p?.person ?? who }));
	const name = useRef<HTMLInputElement>(null), betrag = useRef<HTMLInputElement>(null);
	useAnfangsfokus(p ? betrag : name);
	const { fehler: falsch, item } = lesen(e, id), vorschau = useVorschau(falsch ? null : item);

	function absenden() {
		if (falsch) {
			setFehler(falsch.text);
			insFeld({ name, betrag }[falsch.feld].current);
			return;
		}
		tun.panelZu();
		tun.commit(speichern(item), { ziele: [], toast: p ? t`„${item.name}“ gespeichert.` : t`„${item.name}“ hinzugefügt.`, undoable: true });
	}
	function loeschen() {
		tun.panelZu();
		tun.privatLoeschen(id);
	}
	return (
		<Panel titel={p ? t`Private Ausgabe bearbeiten` : t`Neue private Ausgabe`} ok={p ? t`Speichern` : t`Hinzufügen`} onAbsenden={absenden} onLoeschen={p ? loeschen : undefined}>
			<p className="hint" style={{ fontSize: 13.5 }}>
				{t`Etwas, das eine Person selbst aus ihrem persönlichen Geld bezahlt, etwa Handy, Fitnessstudio oder ein Abo. Es ändert den Plan nicht, denn das persönliche Geld steht dort schon als Ausgabe. Unter „Überweisungen“ siehst du, wie viel davon frei zum Ausgeben bleibt. Gilt in allen Szenarien und ist für alle sichtbar, die den Plan öffnen.`}
			</p>
			<Feld label={t`Bezeichnung`}>
				<input className="input" name="name" ref={name} value={e.name} placeholder={t`z. B. Handy`} autoComplete="off" onChange={(ev) => setze({ name: ev.target.value })} />
			</Feld>
			<div className="pair">
				<Feld label={t`Betrag`}>
					<ZahlFeld einheit="€" name="betrag" ref={betrag} value={e.betrag} placeholder="0" onWert={(text) => setze({ betrag: text })} />
				</Feld>
				<Feld label={t`Rhythmus`}>
					<select className="input" name="rhythmus" value={e.rhythmus} onChange={(ev) => setze({ rhythmus: +ev.target.value })}>
						{RHYTHMEN.filter((r) => PRIVAT_RHYTHMEN.includes(r.v)).map((r) => (
							<option key={r.v} value={r.v}>
								{r.label}
							</option>
						))}
					</select>
				</Feld>
			</div>
			<Feld label={t`Bezahlt von`}>
				<select className="input" name="person" value={e.person} onChange={(ev) => setze({ person: ev.target.value as PersonW })}>
					{(['1', '2'] as const).map((w) => (
						<option key={w} value={w}>
							{ui.personName(w)}
						</option>
					))}
				</select>
			</Feld>
			<Vorschau fehler={fehler}>{vorschau}</Vorschau>
		</Panel>
	);
}
